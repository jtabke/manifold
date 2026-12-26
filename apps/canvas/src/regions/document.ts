import {
  answerWithout,
  validateAnswer,
  type AnswerPage,
} from "./answerPage.ts";
import {
  architectureRoutes,
  branchContext,
  planArchitecture,
  type ArchitectureRequest,
} from "./designArchitecture.ts";
import {
  planWorksheetComponent,
  type WorksheetComponentRequest,
} from "./worksheetComponents.ts";
import {
  planAutoTidyCanvas,
  planDuplicateScopedModel,
  planInstantiatePhysicsBlock,
  type DuplicateScopedModelRequest,
  type InstantiatePhysicsBlockRequest,
} from "./physicsLibrary.ts";
import { planCsvInterpCurve, type CsvCurveRequest } from "./csvCurve.ts";
import {
  planEngineeringProblemEdit,
  type EngineeringProblemEdit,
  type EngineeringProblem,
} from "./engineeringProblems.ts";
import {
  planInvestigationEdit,
  type InvestigationEdit,
} from "./savedInvestigations.ts";
import { designSpaceDimensions } from "./designSpaceInputs.ts";
import { authoredUnitSuffixes } from "../notebook/scientificParser.ts";
import { checkFitPreview, type IndexedFitPreview } from "./indexedFit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { proposeValue } from "./exploration.ts";
import { rejectBindingFeedback } from "./indexedBindingOrder.ts";
import { resolveIndexedInputs } from "./indexedInputs.ts";
import {
  indexedBindingRuntime,
  remapIndexedBindings,
  validateIndexedBinding,
  type IndexedBinding,
} from "./indexedBindings.ts";
import type { IndexedMetric } from "./indexedMetrics.ts";
import {
  detachIndexedLink,
  detailAnalysis,
  indexedLinks,
  linkedPosition,
  refreshIndexedRegion,
  unlinkAnalysis,
} from "./indexedLinks.ts";
import {
  validateIndexedSelection,
  type IndexedSelection,
} from "./indexedSelection.ts";
import {
  planIndexedAnalysis,
  remapColumns,
  type IndexedAnalysis,
} from "./indexedAnalysis.ts";
import {
  type LiveView,
  liveViewReferences,
  validateLiveView,
  remapLiveView,
} from "./liveView.ts";
import {
  type Study,
  type PlotStudy,
  sourceOf,
  studyReferences,
  validateStudy,
} from "./investigations.ts";
import type { CsvStudy } from "./csvStudy.ts";
import { csvChart } from "./csvVisualization.ts";
import type { CsvVisualization } from "./visualization.ts";
import { planModelFromPlot, type PlotModelOptions } from "./plotModel.ts";
import { exteriorNeedsSource, exteriorSources } from "./modelExteriorView.ts";
import { documentTitle } from "./documentTitle.ts";
import {
  ancestors,
  project,
  effective,
  semanticKey,
  mathematical,
  type Projection,
} from "./worksheetProjection.ts";
export {
  ancestors,
  project,
  effective,
  semanticKey,
  curve,
  type Projection,
} from "./worksheetProjection.ts";
import {
  configuredPlot,
  convertedRange,
  type PlotSettings,
  type PlotView,
} from "./plotView.ts";
import {
  validateSizingClosures,
  type SizingClosureLoop,
} from "./sizingClosure.ts";
export type { SizingClosureLoop } from "./sizingClosure.ts";
import {
  conservationNetworkReferences,
  validateConservationNetworks,
  type ConservationNetworkSpec,
} from "./conservationPorts.ts";
export type { ConservationNetworkSpec } from "./conservationPorts.ts";
import { sameJson } from "./immutableJson.ts";
import { noteReferences } from "./noteReferences.ts";
import { PageEdit } from "./pageEdits.ts";
import { readScene, sceneCommands } from "./sceneRecords.ts";
import {
  removeGroupMembers,
  duplicateCalculations,
  type CanvasScene,
  type Viewpoint,
} from "./canvasScene.ts";
/** Compatibility authoring commands over the existing arithmetic; accepted Page/history live in the foundation owner. */
import {
  calculate,
  parse,
  references,
  same,
  type Quantity,
} from "../notebook/math.ts";
import { CanvasDocument, type CanvasRecovery } from "./app/canvasDocument.ts";
import {
  createTaskScheduler,
  freeze,
  type Command,
  type Document as FoundationDocument,
  type Event as FoundationEvent,
  type Reference,
  type Revision,
  type View,
  type Scope,
} from "@manifold/foundation";
import { type Artifact } from "./artifacts.ts";
import {
  DeletionBlocked,
  worksheetDeletionReferences,
} from "./deletionReferences.ts";
import {
  createArtifactComputations,
  type ArtifactExecutor,
} from "./artifactComputations.ts";
import {
  RecentCalculations,
  captureWorksheet,
  type WorksheetReceipt,
  type KeptCalculation,
} from "./worksheetHistory.ts";
import {
  positions,
  regionAdvance,
  freeRegionPosition,
  worksheetObstacles,
  REGION_STEP,
} from "./pageLayout.ts";
export { positions } from "./pageLayout.ts";
import {
  validateIndexedCsv,
  validateIndexedCsvView,
  type IndexedCsv,
  type IndexedCsvView,
} from "./indexedCsv.ts";
import { readCsv, csvQuantity, type CsvData } from "./dataSources.ts";
import {
  evaluateDataset,
  matchesDatasetReview,
  type DatasetComputation,
  type DatasetState,
} from "./datasetModel.ts";
import { checkedDatasetRequest } from "./datasetExecution.ts";
import {
  validateExternalReference,
  type ExternalReference,
} from "./externalReference.ts";
import {
  modelParent,
  modelPath,
  validateModels,
  validateModelPresentation,
  validateWorksheetInterface,
  worksheetMemberId,
  type NestedModel,
  type ModelAppearancePatch,
  type SubsystemVariant,
} from "./models.ts";
export type { SubsystemVariant } from "./models.ts";
import {
  canAddResponseOutput,
  isResponseColor,
  plotOutputs,
  validPlotColors,
  responseQuantity,
} from "./responsePlot.ts";
import {
  isEquationDisplayMode,
  isEquationWidth,
  validateFormatChange,
  type EquationDisplayEdit,
  type EquationDisplayMode,
} from "./equationDisplay.ts";
import { worksheetDisplayUnit } from "./worksheetDisplayUnit.ts";
import {
  QUANTITY_PROVENANCES,
  QUANTITY_ROLES,
  normalizeQuantitySpec,
  type QuantityProvenance,
  type QuantityRole,
  type QuantitySpec,
} from "./quantityRoles.ts";
export {
  QUANTITY_PROVENANCES,
  QUANTITY_ROLES,
  type QuantityProvenance,
  type QuantityRole,
  type QuantitySpec,
};
import type { NumberFormat } from "../notebook/numberFormat.ts";
import { MAX_PAGE_REGIONS } from "./resultSnapshot.ts";
export { MAX_PAGE_REGIONS };
export type Point = { x: number; y: number };
export type QuantitySpecEdit = {
  role?: QuantityRole | null;
  low?: number | null;
  high?: number | null;
  changeCost?: number | null;
  provenance?: QuantityProvenance | null;
  sourceNote?: string | null;
};
export type Region = {
  id: string;
  text: string;
  mathVersion?: 2 | 3;
  label?: string;
  provisional?: boolean;
  requirement?: boolean;
  interfaceHidden?: boolean;
  quantity?: QuantitySpec;
  displayUnit?: string;
  equationDisplay?: EquationDisplayMode;
  equationWidth?: number;
  numberFormat?: NumberFormat;
  data?: CsvData;
  indexedCsv?: IndexedCsv;
  indexedView?: IndexedCsvView;
  indexedAnalysis?: IndexedAnalysis;
  indexedLink?: string;
  indexedSelection?: IndexedSelection;
  indexedBinding?: IndexedBinding;
  csvView?: CsvVisualization;
  csvStudy?: CsvStudy;
  liveView?: LiveView;
  external?: ExternalReference;
  source?: {
    dataset: string;
    row: number;
    column: number;
    raw: string;
    unit: string;
  };
};
export type Context = {
  id: string;
  label: string;
  base: Record<string, string>;
  overrides: Record<string, string>;
};
export type Plot = {
  view?: PlotView;
  study?: PlotStudy;
  id: string;
  output: string;
  extraOutputs?: string[];
  lineColors?: Record<string, string>;
  mathFolded?: true;
  input: string;
  low: number;
  high: number;
  width: number;
  height: number;
  at?: Point;
};
export type Page = {
  numberFormat?: NumberFormat;
  title?: string;
  regions: Region[];
  contexts: Context[];
  active: string;
  layout: Record<string, Point>;
  /** Explicit coordinates produced by the app that can be composed again.
   * Existing placements without provenance stay fixed. */
  autoLayout?: string[];
  plots: Plot[];
  origin: Point;
  links?: Record<string, Record<string, string>>;
  dataRelations?: DatasetComputation[];
  models?: NestedModel[];
  calculations?: KeptCalculation[];
  problems?: EngineeringProblem[];
  closures?: SizingClosureLoop[];
  networks?: ConservationNetworkSpec[];
  /** What the document concludes, for the person who decides. */
  answer?: AnswerPage;
};
export type ConnectionEdit = {
  source: string;
  target: string;
  kind: "compute" | "constrain" | "reference";
  text: string;
  alias: string;
  context: string;
  key: string;
  label: string;
};
export type Receipt = WorksheetReceipt;
/** Foundation changes since the last notification, delivered after session attention/history settles.
 * No previous root across Open. Session-only notifications have no publication. */
export type SessionPublication = Readonly<{
  previous?: FoundationDocument;
  document: FoundationDocument;
  event: FoundationEvent;
}>;
// Concurrent job completions can notify the reader before either completion
// resumes its session callback. Preserve both deltas in that notification.
function combineEvents(
  a: FoundationEvent,
  b: FoundationEvent,
): FoundationEvent {
  const union = (first: readonly string[], next: readonly string[]) =>
    Object.freeze([...new Set([...first, ...next])]);
  return Object.freeze({
    items: union(a.items, b.items),
    affected: union(a.affected, b.affected),
    views: union(a.views, b.views),
    alternatives: union(a.alternatives, b.alternatives),
    receiptIds: union(a.receiptIds, b.receiptIds),
    evidence: a.evidence || b.evidence,
    preview: a.preview || b.preview,
  });
}

const clone = <T>(value: T): T => structuredClone(value);
function assertSynchronous(value: unknown, message: string) {
  if (value && typeof (value as { then?: unknown }).then === "function") {
    void Promise.resolve(value).catch(() => {});
    throw Error(message);
  }
}
function assertFinitePosition(at: Point | undefined): asserts at is Point {
  if (
    !at ||
    !Number.isFinite(at.x) ||
    !Number.isFinite(at.y) ||
    Math.abs(at.x) + Math.abs(at.y) >= 1e12
  )
    throw Error("Choose a finite canvas position.");
}
function assertRegionCapacity(count: number, adding = 1) {
  if (count + adding > MAX_PAGE_REGIONS)
    throw Error(`This page supports up to ${MAX_PAGE_REGIONS} regions.`);
}
function compatibleQuantity(a: Quantity, b: Quantity) {
  return same(a.dimension, b.dimension) && !!a.absolute === !!b.absolute;
}
function markAutomatic(page: Page, ids: Iterable<string>, automatic: boolean) {
  const eligible = new Set(page.autoLayout);
  for (const id of ids) {
    if (automatic) eligible.add(id);
    else eligible.delete(id);
  }
  if (eligible.size) page.autoLayout = [...eligible];
  else delete page.autoLayout;
}

// An unused writing cursor is presentation, not authored content. Retain any
// region that still has a definition in another context or a native plot binding.
function withoutEmpty(page: Page, retained: readonly string[] = []): Page {
  const candidates = page.regions.filter((r) => !r.text.trim());
  if (!candidates.length) return page;
  const protectedIds = new Set<string>(retained);
  for (const r of page.regions)
    if (r.liveView)
      for (const id of liveViewReferences(r.liveView)) protectedIds.add(id);
  for (const bindings of Object.values(page.links || {}))
    for (const target of Object.values(bindings)) protectedIds.add(target);
  for (const problem of page.problems ?? [])
    for (const id of studyReferences(problem)) protectedIds.add(id);
  for (const plot of page.plots) {
    protectedIds.add(plot.input);
    for (const id of studyReferences(plot.study)) protectedIds.add(id);
    for (const out of plotOutputs(plot)) protectedIds.add(out);
  }
  const empty = new Set<string>();
  for (const r of candidates) {
    if (protectedIds.has(r.id)) continue;
    let hasContextText = false;
    for (const c of page.contexts) {
      if ((c.base[r.id] || "").trim() || (c.overrides[r.id] || "").trim()) {
        hasContextText = true;
        break;
      }
    }
    if (!hasContextText) empty.add(r.id);
  }
  if (!empty.size) return page;
  const edit = new PageEdit(page),
    next = edit.page;
  next.regions = next.regions.filter((r) => !empty.has(r.id));
  for (const m of next.models || []) {
    if (![...m.members, ...m.inputs, ...m.outputs].some((id) => empty.has(id)))
      continue;
    const model = edit.model(m.id)!;
    model.members = m.members.filter((id) => !empty.has(id));
    model.inputs = m.inputs.filter((id) => !empty.has(id));
    model.outputs = m.outputs.filter((id) => !empty.has(id));
  }
  for (const id of empty) {
    if (Object.hasOwn(next.layout, id)) delete edit.layout[id];
    if (next.links?.[id]) {
      edit.links(id);
      delete next.links[id];
    }
    for (const c of next.contexts) {
      if (!Object.hasOwn(c.base, id) && !Object.hasOwn(c.overrides, id))
        continue;
      const context = edit.context(c.id)!;
      delete context.base[id];
      delete context.overrides[id];
    }
  }
  if (next.autoLayout) markAutomatic(next, empty, false);
  if (!next.regions.length) next.origin = { x: 110, y: 110 };
  return next;
}
/** A reviewed binding may resolve one input while other authored inputs remain missing. */
export function remainsUnresolved(
  before: Projection,
  after: Projection,
  target: string,
): boolean {
  const missing = (value: string | undefined) =>
    !!value &&
    /^Define [A-Za-z_][A-Za-z_0-9]* with a value and units\.$/.test(value);
  return (
    before.kinds[target] === "equation" &&
    missing(before.errors.get(target)) &&
    missing(after.errors.get(target))
  );
}
// Internal construction only. A public Page, document or staging flag still takes cold admission.
class SessionDraft {
  readonly #owner: CanvasDocument;
  constructor(source: CanvasDocument) {
    this.#owner = source.fork();
  }
  get owner() {
    return this.#owner;
  }
}
export class RegionSession {
  private readonly documentOwner: CanvasDocument;
  private cursors: {
    region: Region;
    index: number;
    automatic?: boolean;
    at?: Point;
    scope?: string;
  }[] = [];
  private cursorOrigin?: Point;
  private cursorPage?: Page;
  private bindingRuntime?: ReturnType<typeof indexedBindingRuntime>;
  private projected(page: Page) {
    const view = this.bindingRuntime?.view(page) ?? page;
    if (!this.derived) return view;
    if (this.derived.base !== view)
      this.derived = { base: view, view: Object.freeze({ ...view }) };
    return this.derived.view!;
  }
  private derived?: { base?: Page; view?: Page };
  /** A function used by the page changed. The document did not, but everything
   * computed from it must be computed again. */
  recompute() {
    this.derived = {};
    this.emit();
  }
  /** The browser host supplies the scheduled CSV reader. Drafts, archives
   * and headless inspection never initiate local reads by themselves. */
  watchIndexedBindings(query: Parameters<typeof indexedBindingRuntime>[0]) {
    if (this.staging || this.closed || this.bindingRuntime)
      throw Error("This session cannot start another CSV reader.");
    const runtime = indexedBindingRuntime(query, () => this.evaluate());
    this.bindingRuntime = runtime;
    runtime.sync(this.documentOwner.page);
    return () => {
      if (this.bindingRuntime !== runtime) return;
      this.bindingRuntime = undefined;
      runtime.dispose();
      if (!this.closed) this.emit();
    };
  }
  get state(): Page {
    return this.projected(this.authoredPage);
  }
  private get authoredPage(): Page {
    const base = this.documentOwner.page;
    if (!this.cursors.length) return base;
    if (this.cursorPage) return this.cursorPage;
    const next: Page = {
      ...base,
      regions: [...base.regions],
      layout: { ...base.layout },
      ...(this.cursorOrigin && !base.regions.length
        ? { origin: this.cursorOrigin }
        : {}),
    };
    for (const cursor of this.cursors) {
      next.regions.splice(
        Math.min(cursor.index, next.regions.length),
        0,
        cursor.region,
      );
      if (cursor.at) next.layout[cursor.region.id] = cursor.at;
      if (cursor.automatic) markAutomatic(next, [cursor.region.id], true);
      if (cursor.scope) {
        next.models = next.models?.map((model) =>
          model.id === cursor.scope
            ? { ...model, members: [...model.members, cursor.region.id] }
            : model,
        );
      }
    }
    return (this.cursorPage = freeze(next));
  }
  get document() {
    return this.documentOwner.document;
  }
  private readonly taskScheduler: ReturnType<typeof createTaskScheduler>;
  private readonly ownsScheduler: boolean;
  readonly samplingAvailable: boolean;
  get executionDiagnostics() {
    return this.taskScheduler.diagnostics();
  }
  private closed = false;
  private attachments = 0;
  /** The application host leases the whole session, including every computation adapter. */
  attach() {
    if (this.closed) throw Error("Workspace owner is closed");
    this.attachments++;
    const detach = this.computations.attach();
    let attached = true;
    return () => {
      if (!attached) return;
      attached = false;
      detach();
      this.attachments--;
      queueMicrotask(() => {
        if (!this.attachments) this.dispose();
      });
    };
  }
  dispose() {
    if (this.closed) return;
    if (!this.staging) {
      this.bindingRuntime?.dispose();
      this.fitPreviews.clear();
    }
    this.bindingRuntime = undefined;
    this.documentOwner.dispose();
    this.closed = true;
    this.computationOwner?.dispose();
    if (this.ownsScheduler) this.taskScheduler.dispose();
    this.stopObserving?.();
    this.stopObserving = undefined;
    this.pendingPublication = undefined;
    this.listeners.clear();
  }
  get foundation() {
    return this.documentOwner.reader;
  }
  get scene(): CanvasScene {
    return readScene(this.document);
  }
  setScene(update: CanvasScene | ((scene: CanvasScene) => CanvasScene)) {
    const expected = this.document,
      before = this.scene,
      scene = typeof update === "function" ? update(before) : update;
    return this.applyCommands(sceneCommands(expected, scene), expected);
  }
  applyCommands(commands: readonly Command[], expected = this.document) {
    const changed = this.documentOwner.applyCommands(commands, expected);
    if (changed) {
      this.recordHistory();
      this.cursorPage = undefined;
      this.emit();
    }
    return changed;
  }
  compute(target: Reference, scope: Scope = "baseline") {
    const job = this.documentOwner.compute(target, scope);
    this.emit();
    void job.completion.then(() => this.emit());
    return job;
  }
  preview(
    target: Reference,
    overrides: readonly { item: string; revision: Revision }[],
  ) {
    const result = this.documentOwner.preview(target, overrides);
    this.emit();
    return result;
  }
  cancelPreview() {
    this.documentOwner.cancelPreview();
    this.emit();
  }
  keepPreview(label: string, view: Omit<View, "alternative">) {
    const result = this.documentOwner.keepPreview(label, view);
    this.recordHistory();
    this.emit();
    return result;
  }
  native(capture?: ReturnType<CanvasDocument["capture"]>) {
    return this.documentOwner.native(capture);
  }
  get artifacts() {
    return this.documentOwner.artifacts;
  }
  get evidenceSequence() {
    return this.documentOwner.evidenceSequence;
  }
  get isSaved() {
    return this.documentOwner.isSaved;
  }
  capture() {
    return this.documentOwner.capture();
  }
  private retentionReviews = new WeakMap<object, number>();
  reviewRetention() {
    const review = this.documentOwner.reviewRetention(this.recent.references);
    this.retentionReviews.set(review, this.recent.version);
    return review;
  }
  compact(review: ReturnType<CanvasDocument["reviewRetention"]>) {
    if (this.retentionReviews.get(review) !== this.recent.version)
      throw Error(
        "Cleanup review is stale because recent calculations changed; review again",
      );
    this.documentOwner.compact(review);
    this.retentionReviews.delete(review);
    this.cursorPage = undefined;
    this.emit();
  }
  checkCapture(capture: ReturnType<CanvasDocument["capture"]>) {
    this.documentOwner.checkCapture(capture);
  }
  acknowledge(capture: ReturnType<CanvasDocument["capture"]>) {
    const before = this.isSaved,
      accepted = this.documentOwner.acknowledge(capture);
    if (before !== this.isSaved) this.emit();
    return accepted;
  }
  setArtifacts = (update: Artifact[] | ((items: Artifact[]) => Artifact[])) => {
    const artifacts =
      typeof update === "function" ? update(this.artifacts) : update;
    this.apply(this.state, false, undefined, artifacts);
  };
  /** Replace the disk-backed snapshot through the existing validated owner. */
  open(recovery: CanvasRecovery) {
    this.documentOwner.open(recovery);
    this.clearCursors();
    this.past = [];
    this.future = [];
    this.recent.clear();
    this.loadedArtifacts = this.artifacts.map(({ id }) => id);
    this.computationOwner?.pauseImported(this.loadedArtifacts);
    this.emit();
  }
  private computationOwner?: ReturnType<typeof createArtifactComputations>;
  private loadedArtifacts: string[] = [];
  get computations(): ReturnType<typeof createArtifactComputations> {
    if (this.closed) throw Error("Workspace owner is closed");
    return (this.computationOwner ??= createArtifactComputations(this, {
      paused: this.loadedArtifacts,
    }));
  }
  private withDraft<T>(
    use: (staged: RegionSession) => T,
    artifactExecutor?: null,
  ): T {
    if (this.closed) throw Error("Workspace owner is closed");
    const staged = new RegionSession(
      new SessionDraft(this.documentOwner),
      () => this.retainedRegions(),
      undefined,
      [],
      true,
      undefined,
      { artifactExecutor },
    );
    staged.bindingRuntime = this.bindingRuntime;
    staged.fitPreviews = this.fitPreviews;
    try {
      return use(staged);
    } finally {
      staged.dispose();
    }
  }
  /** Build a reviewable command batch without publishing, executing or changing attention. */
  prepare<T>(operation: (staged: RegionSession) => T) {
    const expected = this.document;
    return this.withDraft((staged) => {
      const value = operation(staged);
      assertSynchronous(value, "Workspace preparations must be synchronous");
      return Object.freeze({
        expected,
        commands: staged.documentOwner.stagedCommands(),
        value,
      });
    }, null);
  }
  /** Staging runs only synchronous domain commands; subscribers see one final publication. */
  atomic<T>(
    operation: (staged: RegionSession) => T,
    undoAttention?: () => void,
  ): T {
    const expected = this.document,
      beforeMeaning = semanticKey(this.state);
    return this.withDraft((staged) => {
      staged.cursors = this.cursors;
      staged.cursorOrigin = this.cursorOrigin;
      const value = operation(staged);
      assertSynchronous(value, "Workspace operations must be synchronous");
      const changed = this.documentOwner.applyCommands(
        staged.documentOwner.stagedCommands(),
        expected,
        !!undoAttention,
      );
      if (changed) this.recordHistory(undoAttention);
      this.cursors = staged.cursors;
      this.cursorOrigin = staged.cursorOrigin;
      this.cursorPage = undefined;
      if (semanticKey(staged.state) !== beforeMeaning) this.evaluate();
      else this.emit();
      return value;
    });
  }
  private recent = new RecentCalculations();
  get receipts() {
    return this.recent.receipts;
  }
  get recentHistory() {
    return this.recent.diagnostics;
  }
  currentCalculation() {
    return captureWorksheet(
      this.projected(this.documentOwner.page),
      this.document,
    );
  }
  clearRecentCalculations() {
    this.recent.clear();
    this.emit();
  }
  keepCalculation(id: string, label?: string) {
    const receipt = this.receipts.find((r) => r.id === id);
    if (!receipt)
      throw Error(
        "This recent calculation is no longer available. Keep current work or choose another snapshot.",
      );
    return this.keepReceipt(receipt, label);
  }
  keepCurrentCalculation(label?: string) {
    const receipt = this.currentCalculation();
    if (!receipt.definitions.length)
      throw Error("Write mathematics before keeping a calculation.");
    return this.keepReceipt(receipt, label);
  }
  private keepReceipt(receipt: WorksheetReceipt, label?: string) {
    if (!receipt.definitions.length)
      throw Error("Write mathematics before keeping a calculation.");
    const name = label ?? `${receipt.contextLabel} calculation`;
    const existing = this.state.calculations?.find(
      (c) =>
        c.snapshot.id === receipt.id ||
        (c.snapshot.key === receipt.key && c.label === name),
    );
    if (existing) return existing.id;
    const calculation = {
      id: `kept-calculation-${crypto.randomUUID()}`,
      label: name,
      snapshot: receipt,
    };
    this.apply({
      ...this.state,
      calculations: [...(this.state.calculations ?? []), calculation],
    });
    return calculation.id;
  }
  removeCalculation(id: string) {
    if (this.state.calculations?.some((c) => c.id === id))
      this.apply({
        ...this.state,
        calculations: this.state.calculations.filter((c) => c.id !== id),
      });
  }
  /** Optional browser arrangement restoration; accepted definitions and views restore through the owner. */
  private past: { undo?: () => void }[] = [];
  private future: { undo?: () => void }[] = [];
  private listeners = new Set<(publication?: SessionPublication) => void>();
  private stopObserving?: () => void;
  private pendingPublication?: SessionPublication;
  private version = 0;
  notificationVersion = () => this.version;
  private staging = false;
  private retainedRegions: () => string[];
  constructor(
    initial?: Page | SessionDraft,
    retainedRegions: () => string[] = () => [],
    document?: FoundationDocument,
    artifacts: readonly Artifact[] = [],
    staging = false,
    recovery?: CanvasRecovery,
    execution: {
      artifactExecutor?: ArtifactExecutor | null;
      scheduler?: ReturnType<typeof createTaskScheduler>;
    } = {},
  ) {
    this.taskScheduler = execution.scheduler ?? createTaskScheduler();
    this.ownsScheduler = !execution.scheduler;
    this.samplingAvailable = execution.artifactExecutor !== null;
    this.retainedRegions = retainedRegions;
    if (initial instanceof SessionDraft) {
      this.documentOwner = initial.owner;
      this.staging = true;
      return;
    }
    this.loadedArtifacts = artifacts.map((a) => a.id);
    const page = initial
      ? document
        ? initial
        : withoutEmpty(initial, this.retainedRegions())
      : {
          regions: [],
          contexts: [
            { id: "original", label: "Original", base: {}, overrides: {} },
          ],
          active: "original",
          layout: {},
          plots: [],
          origin: { x: 110, y: 110 },
        };
    this.documentOwner = new CanvasDocument(
      page,
      document,
      artifacts,
      staging,
      recovery,
      this.taskScheduler,
      execution.artifactExecutor,
    );
    this.staging = staging;
  }
  subscribe = (listener: (publication?: SessionPublication) => void) => {
    if (!this.stopObserving && !this.staging && !this.closed) {
      const reader = this.foundation;
      let previous = reader.read(),
        binding = reader.stamp().binding;
      this.stopObserving = reader.subscribe((event) => {
        const document = reader.read(),
          nextBinding = reader.stamp().binding,
          pending = this.pendingPublication;
        this.pendingPublication = Object.freeze({
          previous:
            binding !== nextBinding
              ? undefined
              : pending
                ? pending.previous
                : previous,
          document,
          event: pending ? combineEvents(pending.event, event) : event,
        });
        previous = document;
        binding = nextBinding;
      });
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.stopObserving?.();
        this.stopObserving = undefined;
        this.pendingPublication = undefined;
      }
    };
  };
  private emit() {
    if (this.staging) return;
    this.bindingRuntime?.sync(this.documentOwner.page);
    const publication = this.pendingPublication;
    this.pendingPublication = undefined;
    this.version++;
    this.listeners.forEach((listener) => listener(publication));
  }
  private recordHistory(undo?: () => void) {
    this.future = [];
    this.past.push(undo ? { undo } : {});
    this.past = this.past.slice(-this.documentOwner.historySize);
  }
  private clearCursors() {
    this.cursors = [];
    this.cursorOrigin = undefined;
    this.cursorPage = undefined;
  }
  private apply(
    next: Page,
    evaluate = false,
    undo?: () => void,
    artifacts: Artifact[] = this.artifacts,
  ) {
    const accepted = withoutEmpty(next, [
        ...this.retainedRegions(),
        ...artifacts.flatMap((a) => [a.input, a.output]),
      ]),
      ids = new Set(accepted.regions.map((r) => r.id));
    const cursors = next.regions.flatMap((region, index) =>
      ids.has(region.id)
        ? []
        : [
            {
              region: freeze(clone(region)),
              automatic: next.autoLayout?.includes(region.id),
              index,
              ...(next.layout[region.id]
                ? { at: freeze(clone(next.layout[region.id])) }
                : {}),
              ...(modelParent(next, region.id)
                ? { scope: modelParent(next, region.id) }
                : {}),
            },
          ],
    );
    const changed = this.documentOwner.apply(accepted, !!undo, artifacts);
    if (changed) this.recordHistory(undo);
    this.cursors = cursors;
    this.cursorOrigin = next.origin;
    this.cursorPage = undefined;
    if (evaluate) this.evaluate();
    else this.emit();
  }
  get canUndo() {
    return this.documentOwner.canUndo;
  }
  get canRedo() {
    return this.documentOwner.canRedo;
  }
  create(at?: Point, scope?: string, automatic = !at): string {
    if (scope && !at) {
      const current = positions(this.state),
        members = this.state.models?.find((m) => m.id === scope)?.members || [];
      const last = this.state.regions
        .filter((r) => members.includes(r.id))
        .at(-1);
      at = last
        ? {
            x: current[last.id].x,
            y: current[last.id].y + regionAdvance(last.text),
          }
        : { x: 110, y: 130 };
    }
    const edit = new PageEdit(this.state),
      next = edit.page,
      id = `region-${crypto.randomUUID()}`;
    if (!next.regions.length && at) next.origin = at;
    if (at && (next.regions.length || !automatic)) {
      edit.layout[id] = at;
      if (automatic) markAutomatic(next, [id], true);
    }
    next.regions = [...next.regions, { id, text: "", mathVersion: 3 }];
    if (scope) edit.model(scope)?.members.push(id);
    this.apply(next);
    return id;
  }
  /** Copy authored regions with fresh identities and unambiguous local symbol names. */
  duplicateRegions(ids: readonly string[], placements: Record<string, Point>) {
    const next = clone(this.state),
      selected = new Set(ids),
      projection = project(this.state);
    const source = next.regions.filter((r) => selected.has(r.id));
    assertRegionCapacity(next.regions.length, source.length);
    const mapping = new Map(
      source.map((r) => [r.id, `region-${crypto.randomUUID()}`]),
    );
    const used = new Set(
      next.contexts.flatMap((context) =>
        [...project(this.state, context.id).statements.values()].map(
          (s) => s.name,
        ),
      ),
    );
    for (const r of next.regions)
      if (r.indexedBinding) used.add(r.indexedBinding.name);
    const names = new Map<string, string>();
    for (const region of source) {
      const statement = projection.statements.get(region.id);
      const original =
        region.indexedBinding?.name ??
        (statement && !statement.anonymous && statement.relation === "="
          ? statement.name
          : undefined);
      if (!original) continue;
      let name = `${original}_copy`,
        suffix = 2;
      while (used.has(name)) name = `${original}_copy${suffix++}`;
      used.add(name);
      names.set(region.id, name);
    }
    const rewrite = (text: string, id: string) => {
      const aliases = new Map<string, string>();
      const own = projection.statements.get(id);
      if (own && names.has(id)) aliases.set(own.name, names.get(id)!);
      else if (own && own.relation !== "=") {
        const source = projection.sources[own.name]?.find((target) =>
          names.has(target),
        );
        if (source) aliases.set(own.name, names.get(source)!);
      }
      for (const [alias, target] of Object.entries(
        projection.bindings[id] || {},
      ))
        if (names.has(target)) aliases.set(alias, names.get(target)!);
      return text.replace(
        /[\p{L}_][\p{L}\p{N}_]*/gu,
        (token) => aliases.get(token) || token,
      );
    };
    for (const region of source) {
      const id = mapping.get(region.id)!;
      next.regions.push({
        ...region,
        id,
        text:
          region.liveView || region.indexedCsv
            ? region.text
            : rewrite(region.text, region.id),
        ...(region.liveView
          ? { liveView: remapLiveView(region.liveView, mapping) }
          : {}),
        ...(region.source
          ? {
              source: {
                ...region.source,
                dataset:
                  mapping.get(region.source.dataset) || region.source.dataset,
              },
            }
          : {}),
      });
      // Ordinary duplication creates independent snapshots. Only the explicit
      // linked-view command subscribes a new card to an existing selection.
      const copy = next.regions.at(-1)!;
      if (region.indexedLink || region.indexedSelection)
        detachIndexedLink(copy);
      if (region.indexedAnalysis) {
        const { join, model } = region.indexedAnalysis;
        copy.indexedAnalysis = {
          ...region.indexedAnalysis,
          ...(join && {
            join: { ...join, source: mapping.get(join.source) ?? join.source },
          }),
          ...(model && {
            model: {
              ...model,
              input: mapping.get(model.input) ?? model.input,
              output: mapping.get(model.output) ?? model.output,
            },
          }),
        };
      }
      if (region.indexedBinding) {
        const { dataset } = region.indexedBinding;
        const name = names.get(region.id)!;
        copy.text = name + " :=";
        copy.indexedBinding = {
          ...region.indexedBinding,
          name,
          dataset: mapping.get(dataset) ?? dataset,
        };
      }
      const at = placements[region.id] || positions(this.state)[region.id];
      next.layout[id] = { x: at.x + 24, y: at.y + 24 };
      const parent = next.models?.find((model) =>
        model.members.includes(region.id),
      );
      parent?.members.push(id);
      const bindings = {
        ...projection.bindings[region.id],
        ...next.links?.[region.id],
      };
      if (Object.keys(bindings).length)
        (next.links ||= {})[id] = Object.fromEntries(
          Object.entries(bindings).map(([alias, target]) => [
            // Prose aliases are authored text, not mathematical variable names.
            projection.kinds[region.id] === "note"
              ? alias
              : names.get(target) || alias,
            mapping.get(target) || target,
          ]),
        );
      for (const context of next.contexts)
        for (const key of ["base", "overrides"] as const)
          if (context[key][region.id] !== undefined)
            context[key][id] = rewrite(context[key][region.id], region.id);
    }
    const groups = duplicateCalculations(this.scene.groups, mapping);
    if (groups.length) {
      this.atomic((staged) => {
        staged.apply(next);
        staged.setScene((scene) => ({
          ...scene,
          groups: [...scene.groups, ...groups],
        }));
      });
    } else this.apply(next);
    return [...mapping.values()];
  }
  renameDocument(value: string) {
    const title = documentTitle(value);
    if (title !== this.state.title) this.apply({ ...this.state, title });
  }
  /** Refuse partial deletion of live engineering dependencies rather than silently rebinding them. */
  deleteRegions(ids: readonly string[]) {
    const requested = new Set(ids);
    const removed = new Set(
      this.state.regions
        .filter(({ id }) => requested.has(id))
        .map(({ id }) => id),
    );
    if (!removed.size) return;
    const blockers = worksheetDeletionReferences(
      this.state,
      this.artifacts,
      removed,
    );
    if (blockers.length) throw new DeletionBlocked(blockers);
    const next = clone(this.state);
    next.regions = next.regions.filter((r) => !removed.has(r.id));
    for (const r of next.regions)
      if (r.indexedLink && indexedLinks(next.regions, r.id).ids.length === 1)
        detachIndexedLink(r);
    for (const r of next.regions)
      if (
        r.indexedSelection &&
        !r.indexedLink &&
        !r.indexedAnalysis?.model &&
        !next.regions.some((v) => v.indexedBinding?.dataset === r.id)
      )
        delete r.indexedSelection;
    markAutomatic(next, removed, false);
    for (const id of removed) {
      delete next.layout[id];
      if (next.links) delete next.links[id];
      for (const context of next.contexts) {
        delete context.base[id];
        delete context.overrides[id];
      }
    }
    for (const model of next.models || []) {
      model.members = model.members.filter((id) => !removed.has(id));
      model.inputs = model.inputs.filter((id) => !removed.has(id));
      model.outputs = model.outputs.filter((id) => !removed.has(id));
    }
    if (next.closures?.length) {
      const kept = next.closures.filter(
        (c) => !removed.has(c.inputId) && !removed.has(c.targetId),
      );
      if (kept.length) next.closures = kept;
      else delete next.closures;
    }
    if (next.networks?.length) {
      const kept = next.networks.filter(
        (net) =>
          !conservationNetworkReferences(net).some((ref) => removed.has(ref)),
      );
      if (kept.length) next.networks = kept;
      else delete next.networks;
    }
    if (next.answer) next.answer = answerWithout(next.answer, removed);
    this.apply(next);
  }
  setAnswer(answer: AnswerPage | null): void {
    const next = clone(this.state);
    if (answer === null) delete next.answer;
    else {
      validateAnswer(this.state, answer);
      next.answer = clone(answer);
    }
    if (!sameJson(next.answer, this.state.answer)) this.apply(next);
  }
  /** Assign several inputs in one Undo step, in SI. */
  assignInputs(values: Readonly<Record<string, number>>): void {
    this.atomic((staged) => {
      for (const [id, value] of Object.entries(values)) {
        const result = staged.write(
          id,
          proposeValue(staged.state, id, value).text,
        );
        if (!result.ok) throw Error(result.error);
      }
    });
  }
  setConservationNetwork(spec: ConservationNetworkSpec): string {
    const entry = clone(spec);
    const next = clone(this.state);
    const existing = next.networks ?? [];
    const idx = existing.findIndex((n) => n.id === entry.id);
    const updated =
      idx >= 0
        ? existing.map((n, i) => (i === idx ? entry : n))
        : [...existing, entry];
    validateConservationNetworks(next, updated);
    next.networks = updated;
    this.apply(next);
    return entry.id;
  }
  removeConservationNetwork(id: string): void {
    const existing = this.state.networks;
    if (!existing?.some((n) => n.id === id))
      throw Error("Conservation network not found.");
    const next = clone(this.state);
    const kept = next.networks!.filter((n) => n.id !== id);
    if (kept.length) next.networks = kept;
    else delete next.networks;
    this.apply(next);
  }
  setSizingClosure(
    loop: Omit<SizingClosureLoop, "id"> & { id?: string },
  ): string {
    const id = loop.id || "closure-" + crypto.randomUUID();
    const entry: SizingClosureLoop = {
      id,
      ...(loop.name?.trim() ? { name: loop.name.trim() } : {}),
      inputId: loop.inputId,
      targetId: loop.targetId,
      ...(loop.tolerance !== undefined ? { tolerance: loop.tolerance } : {}),
      ...(loop.maxIterations !== undefined
        ? { maxIterations: loop.maxIterations }
        : {}),
      ...(loop.damping !== undefined ? { damping: loop.damping } : {}),
      ...(loop.enabled !== undefined ? { enabled: loop.enabled } : {}),
    };
    const next = clone(this.state);
    const existing = next.closures ?? [];
    const idx = existing.findIndex(
      (c) => c.id === id || c.inputId === entry.inputId,
    );
    const updated =
      idx >= 0
        ? existing.map((c, i) => (i === idx ? entry : c))
        : [...existing, entry];
    validateSizingClosures(next, updated);
    next.closures = updated;
    this.apply(next);
    return id;
  }
  toggleSizingClosure(id: string, enabled?: boolean): void {
    const existing = this.state.closures;
    if (!existing?.some((c) => c.id === id))
      throw Error("Sizing closure loop not found.");
    const next = clone(this.state);
    next.closures = next.closures!.map((c) =>
      c.id === id ? { ...c, enabled: enabled ?? c.enabled === false } : c,
    );
    validateSizingClosures(next, next.closures);
    this.apply(next);
  }
  removeSizingClosure(id: string): void {
    const existing = this.state.closures;
    if (!existing?.some((c) => c.id === id))
      throw Error("Sizing closure loop not found.");
    const next = clone(this.state);
    const kept = next.closures!.filter((c) => c.id !== id);
    if (kept.length) next.closures = kept;
    else delete next.closures;
    this.apply(next);
  }
  createLiveView(view: LiveView, at?: Point, scope?: string): string {
    validateLiveView(this.state, view);
    assertRegionCapacity(this.state.regions.length);
    const edit = new PageEdit(this.state),
      id = "region-" + crypto.randomUUID();
    const page = edit.page;
    if (!at) {
      const places = positions(page);
      at = {
        x: page.origin.x,
        y: Math.max(
          page.origin.y,
          ...page.regions.map(
            (r) =>
              places[r.id].y +
              (r.liveView?.height ??
                (r.data || r.indexedCsv ? 350 : regionAdvance(r.text))) +
              32,
          ),
          ...page.plots.map((p) => places[p.id].y + p.height + 32),
        ),
      };
    }
    assertFinitePosition(at);
    edit.layout[id] = { x: at.x, y: at.y };
    page.regions = [
      ...page.regions,
      { id, text: "View · " + view.title, liveView: structuredClone(view) },
    ];
    if (scope) edit.model(scope)?.members.push(id);
    this.apply(page);
    return id;
  }
  setLiveView(id: string, view: LiveView): void {
    const edit = new PageEdit(this.state);
    const r = edit.region(id);
    if (!r?.liveView) throw Error("Choose an existing live view.");
    validateLiveView(this.state, view, false, r.liveView);
    if (sameJson(view, r.liveView)) return;
    r.liveView = structuredClone(view);
    r.text = "View · " + view.title;
    this.apply(edit.page);
  }
  /** Store results that an external tool computed for the present inputs. With
   * `withLastEdit` they join the edit that called for them, so one Undo reverts both. */
  recordExternalResults(
    views: ReadonlyMap<string, LiveView>,
    withLastEdit = false,
  ): void {
    const edit = new PageEdit(this.state);
    for (const [id, view] of views) {
      const region = edit.region(id);
      if (!region?.liveView) throw Error("Choose an existing live view.");
      validateLiveView(this.state, view, false, region.liveView);
      region.liveView = structuredClone(view);
    }
    const { artifacts, scene } = this;
    if (
      withLastEdit &&
      this.documentOwner.canUndo &&
      !this.documentOwner.canRedo &&
      !this.documentOwner.reader.preview()
    ) {
      this.documentOwner.undo();
      try {
        // A page cannot restore drawings that the last edit also changed.
        if (sameJson(this.scene, scene)) {
          this.apply(edit.page, true, this.past.at(-1)?.undo, artifacts);
          this.past.splice(-2, 1);
          return;
        }
      } catch {
        // The last edit created objects, whose identities cannot be reused.
      }
      // Restore that edit in full; the results become a step of their own.
      this.documentOwner.redo();
    }
    this.apply(edit.page, true);
  }
  editEngineeringProblem(change: EngineeringProblemEdit) {
    const { id, problems } = planEngineeringProblemEdit(this.state, change);
    if (sameJson(problems, this.state.problems)) return id;
    const next = { ...this.state };
    if (problems.length) next.problems = problems;
    else delete next.problems;
    this.apply(next);
    return id;
  }
  editSavedInvestigation(change: InvestigationEdit) {
    const { id, plot, entries } = planInvestigationEdit(this.state, change);
    const edit = new PageEdit(this.state);
    const problem = edit.problem(plot);
    if (problem) {
      if (sameJson(problem.investigations, entries)) return id;
      if (entries.length) problem.investigations = entries;
      else delete problem.investigations;
      this.apply(edit.page);
      return id;
    }
    const target = edit.plot(plot)!;
    if (sameJson(target.study?.investigations, entries)) return id;
    const study = { ...target.study };
    if (entries.length) study.investigations = entries;
    else delete study.investigations;
    if (Object.keys(study).length) target.study = study;
    else delete target.study;
    this.apply(edit.page);
    return id;
  }
  setInvestigation(id: string, study: Study | null) {
    const source = sourceOf(this.state, id);
    if (study !== null) validateStudy(this.state, source, study);
    // Plot setup and named candidate investigations have independent owners.
    // A setup replacement can make a saved request stale, never overwrite it.
    if (source.kind === "plot") {
      const existing = source.plot.study?.investigations;
      const supplied = (study as PlotStudy | null)?.investigations;
      if (supplied !== undefined && !sameJson(existing, supplied))
        throw Error(
          "Use the saved investigation commands to change these settings.",
        );
      if (existing)
        study = { ...(study as PlotStudy | null), investigations: existing };
    }
    const previous = source.kind === "plot" ? source.plot.study : source.study;
    if (sameJson(previous ?? null, study)) return;
    const edit = new PageEdit(this.state);
    if (source.kind === "csv") {
      const region = edit.region(id)!;
      if (study === null) delete region.csvStudy;
      else region.csvStudy = structuredClone(study as CsvStudy);
    } else {
      const plot = edit.plot(id)!;
      if (study === null) delete plot.study;
      else {
        plot.study = structuredClone(study as PlotStudy);
        if (plot.study.space && !plot.study.space.dimensions)
          plot.study.space.dimensions = designSpaceDimensions(
            this.state,
            plot.study.space,
          );
      }
    }
    this.apply(edit.page);
  }
  setCsvView(id: string, view: CsvVisualization | null) {
    const edit = new PageEdit(this.state);
    const region = edit.region(id);
    if (!region?.data) throw Error("Choose an imported CSV dataset.");
    if (view === null) {
      if (!region.csvView) return;
      delete region.csvView;
    } else {
      csvChart(region.data, view);
      if (sameJson(region.csvView, view)) return;
      region.csvView = structuredClone(view);
    }
    this.apply(edit.page);
  }
  importIndexedCsv(source: IndexedCsv, at: Point, scope?: string) {
    validateIndexedCsv(source);
    assertRegionCapacity(this.state.regions.length);
    const edit = new PageEdit(this.state),
      id = "region-" + crypto.randomUUID();
    edit.page.regions = [
      ...edit.page.regions,
      {
        id,
        text: "Data · " + source.name,
        indexedCsv: structuredClone(source),
      },
    ];
    edit.layout[id] = at;
    if (scope) {
      const model = edit.model(scope);
      if (!model) throw Error("This worksheet model is no longer available.");
      model.members.push(id);
    }
    this.apply(edit.page);
    return id;
  }
  refreshIndexedCsv(id: string, previousKey: string, next: IndexedCsv) {
    validateIndexedCsv(next);
    const edit = new PageEdit(this.state),
      region = edit.region(id);
    if (!region?.indexedCsv || region.indexedCsv.key !== previousKey)
      throw Error("This CSV source changed. Refresh it again.");
    const previous = region.indexedCsv;
    const snapshot = structuredClone(next);
    const peers = new Set(indexedLinks(this.state.regions, id).ids);
    for (const peer of peers)
      refreshIndexedRegion(edit.region(peer)!, snapshot);
    // A lookup refresh changes column positions even on independent sources.
    // Remap in the same transaction so a missing header rolls everything back.
    for (const r of this.state.regions) {
      const join = r.indexedAnalysis?.join;
      if (!join || !peers.has(join.source)) continue;
      const changed = edit.region(r.id)!;
      const [right, ...columns] = remapColumns(
        [join.right, ...join.columns],
        previous,
        snapshot,
      );
      changed.indexedAnalysis = {
        ...changed.indexedAnalysis!,
        join: { ...join, right, columns },
      };
      delete changed.indexedSelection;
    }
    this.apply(edit.page);
  }
  addLinkedAnalysis(
    id: string,
    analysis?: IndexedAnalysis,
    at?: Point,
  ): string {
    const edit = new PageEdit(this.state);
    const origin = edit.region(id);
    if (!origin?.indexedCsv || !origin.indexedAnalysis)
      throw Error("Choose a saved indexed CSV analysis.");
    assertRegionCapacity(edit.page.regions.length);
    const spec =
      analysis === undefined
        ? detailAnalysis(origin.indexedAnalysis)
        : analysis;
    planIndexedAnalysis(
      origin.indexedCsv,
      spec,
      resolveIndexedInputs(this.state, spec),
    );
    const position = at === undefined ? linkedPosition(this.state, id) : at;
    assertFinitePosition(position);
    const peer = "region-" + crypto.randomUUID();
    origin.indexedLink ??= crypto.randomUUID();
    edit.page.regions = [
      ...edit.page.regions,
      {
        id: peer,
        text: origin.text,
        indexedCsv: origin.indexedCsv,
        indexedAnalysis: structuredClone(spec),
        indexedLink: origin.indexedLink,
      },
    ];
    edit.layout[peer] = { x: position.x, y: position.y };
    const parent = modelParent(this.state, id);
    if (parent) edit.model(parent)!.members.push(peer);
    this.apply(edit.page);
    return peer;
  }
  unlinkIndexedAnalysis(id: string) {
    const edit = new PageEdit(this.state);
    unlinkAnalysis(edit, id);
    this.apply(edit.page);
  }
  setIndexedSelection(id: string, selection: IndexedSelection | null) {
    const edit = new PageEdit(this.state);
    const { ids, driver, active } = indexedLinks(this.state.regions, id);
    if (
      ids.length < 2 &&
      !edit.region(id)?.indexedAnalysis?.model &&
      !this.state.regions.some((r) => r.indexedBinding?.dataset === id)
    )
      throw Error(
        "Choose an analysis with a model, linked views or bound quantities.",
      );
    const region = edit.region(id)!;
    if (selection !== null) {
      validateIndexedSelection(
        region.indexedCsv!,
        region.indexedAnalysis!,
        selection,
      );
      if (driver === id && sameJson(active?.selection, selection)) return;
    } else if (!driver) return;
    if (driver) delete edit.region(driver)!.indexedSelection;
    if (selection !== null)
      region.indexedSelection = structuredClone(selection);
    if (selection) rejectBindingFeedback(edit.page);
    this.apply(edit.page);
  }
  // Previews live only for this session. Staging shares the registry for
  // guarded edits, and receives the same content check as a direct Apply.
  private fitPreviews = new Map<string, IndexedFitPreview>();
  rememberIndexedFit(preview: IndexedFitPreview) {
    checkFitPreview(this.state, preview.dataset, preview);
    for (const [id, previous] of this.fitPreviews) {
      if (previous.dataset !== preview.dataset) continue;
      if (previous.key !== preview.key) this.fitPreviews.delete(id);
      else if (sameJson(previous.fit, preview.fit)) return id;
    }
    const id = crypto.randomUUID();
    this.fitPreviews.set(id, preview);
    return id;
  }
  applyIndexedFit(dataset: string, previewId: string) {
    const preview = this.fitPreviews.get(previewId);
    const page = this.state;
    checkFitPreview(page, dataset, preview);
    const p = project(page);
    const updates = preview.result.parameters.map(({ id, value }) => {
      const quantity = responseQuantity(p, id)!;
      const unit = worksheetInputUnit(p.statements.get(id), quantity);
      const base = unit.toBase(value);
      const { text } = proposeValue(page, id, base);
      return { id, base, text, quantity };
    });
    const apply = (draft: RegionSession) => {
      for (const { id, text } of updates) {
        const written = draft.write(id, text);
        if (!written.ok)
          throw Error(written.error || "Could not apply this model fit.");
      }
      const result = project(draft.state);
      for (const { id, base, quantity } of updates) {
        const q = responseQuantity(result, id);
        if (
          !q ||
          !compatibleQuantity(q, quantity) ||
          Math.abs(q.value - base) >
            1e-6 * Math.max(Math.abs(base), Number.MIN_VALUE)
        )
          throw Error(
            "A fitted value cannot be represented with the worksheet input's units.",
          );
      }
    };
    if (this.staging) apply(this);
    else this.atomic(apply);
  }
  bindIndexedQuantity(
    dataset: string,
    name: string,
    metric: IndexedMetric,
    at?: Point,
  ): string {
    const page = this.state;
    const binding = { dataset, name, metric };
    validateIndexedBinding(page, binding);
    if (page.contexts.some((c) => project(page, c.id).sources[name]?.length))
      throw Error("That quantity already exists. Choose a distinct name.");
    assertRegionCapacity(page.regions.length);
    const spot = at === undefined ? linkedPosition(page, dataset) : at;
    assertFinitePosition(spot);
    const edit = new PageEdit(page),
      id = "region-" + crypto.randomUUID();
    edit.page.regions = [
      ...page.regions,
      {
        id,
        text: name + " :=",
        mathVersion: 3,
        indexedBinding: clone(binding),
      },
    ];
    edit.layout[id] = { x: spot.x, y: spot.y };
    const parent = modelParent(page, dataset);
    if (parent) edit.model(parent)!.members.push(id);
    rejectBindingFeedback(edit.page);
    this.apply(edit.page);
    return id;
  }
  setIndexedMetric(id: string, metric: IndexedMetric) {
    const edit = new PageEdit(this.state);
    const region = edit.region(id);
    if (!region?.indexedBinding) throw Error("Choose a bound CSV quantity.");
    const next = { ...region.indexedBinding, metric };
    validateIndexedBinding(this.state, next);
    if (sameJson(metric, region.indexedBinding.metric)) return;
    region.indexedBinding = clone(next);
    this.apply(edit.page);
  }
  setIndexedAnalysis(id: string, analysis: IndexedAnalysis | null) {
    const edit = new PageEdit(this.state),
      region = edit.region(id);
    if (!region?.indexedCsv) throw Error("Choose an indexed CSV source.");
    if (analysis !== null)
      planIndexedAnalysis(
        region.indexedCsv,
        analysis,
        resolveIndexedInputs(this.state, analysis),
      );
    if (sameJson(region.indexedAnalysis ?? null, analysis)) return;
    if (region.indexedAnalysis)
      remapIndexedBindings(edit, id, region.indexedAnalysis, analysis);
    if (analysis === null && region.indexedLink) unlinkAnalysis(edit, id);
    delete region.indexedSelection;
    if (analysis === null) delete region.indexedAnalysis;
    else region.indexedAnalysis = structuredClone(analysis);
    if (analysis?.model) rejectBindingFeedback(edit.page);
    this.apply(edit.page);
  }
  setIndexedCsvView(id: string, view: IndexedCsvView | null) {
    const edit = new PageEdit(this.state),
      region = edit.region(id);
    if (!region?.indexedCsv) throw Error("Choose an indexed CSV source.");
    if (view !== null) validateIndexedCsvView(region.indexedCsv, view);
    if (sameJson(region.indexedView ?? null, view)) return;
    if (view === null) delete region.indexedView;
    else region.indexedView = structuredClone(view);
    this.apply(edit.page);
  }
  importData(
    name: string,
    csv: string,
    at: Point,
    scope?: string,
    origin?: CsvData["origin"],
  ): string {
    const data = {
      name,
      csv,
      ...(origin ? { origin: structuredClone(origin) } : {}),
    };
    readCsv(data);
    assertRegionCapacity(this.state.regions.length);
    const edit = new PageEdit(this.state),
      next = edit.page,
      id = `region-${crypto.randomUUID()}`;
    next.regions = [...next.regions, { id, text: `Data · ${name}`, data }];
    edit.layout[id] = at;
    if (scope) edit.model(scope)?.members.push(id);
    this.apply(next);
    return id;
  }
  reference(
    name: string,
    external: ExternalReference,
    at: Point,
    scope?: string,
    existing?: string,
  ): string {
    validateExternalReference(external);
    external = {
      url: external.url,
      ...(external.revision ? { revision: external.revision } : {}),
    };
    if (!name.trim() || name.length > 160)
      throw Error("Name the source in 160 characters or fewer.");
    const edit = new PageEdit(this.state),
      next = edit.page;
    if (existing) {
      const region = edit.region(existing);
      if (!region?.external) throw Error("This reference no longer exists.");
      region.label = name;
      region.external = clone(external);
      this.apply(next);
      return region.id;
    }
    assertRegionCapacity(next.regions.length);
    const id = `region-${crypto.randomUUID()}`;
    next.regions = [
      ...next.regions,
      {
        id,
        text: `Source · ${name}`,
        label: name,
        external: clone(external),
      },
    ];
    edit.layout[id] = at;
    if (scope) edit.model(scope)?.members.push(id);
    this.apply(next);
    return id;
  }
  /** Compatibility API: explicitly enables v2, never downgrades v3. */
  enableScientificMath(id: string) {
    this.upgradeMath(id, 2);
  }
  enableScientificMathV3(id: string) {
    this.upgradeMath(id, 3);
  }
  private upgradeMath(id: string, version: 2 | 3) {
    const edit = new PageEdit(this.state),
      region = edit.region(id);
    if (
      !region ||
      region.liveView ||
      region.data ||
      region.indexedCsv ||
      region.indexedBinding ||
      region.external ||
      region.source
    )
      throw Error("Choose a plain worksheet equation.");
    if ((region.mathVersion ?? 1) >= version) return;
    region.mathVersion = version;
    this.apply(edit.page, true);
  }
  quantityFromCell(
    dataset: string,
    row: number,
    column: number,
    name: string,
    unit: string,
    at: Point,
  ): string {
    const data = this.state.regions.find((r) => r.id === dataset)?.data;
    if (!data) throw Error("This data source is unavailable.");
    if (project(this.state).sources[name]?.length)
      throw Error("That quantity already exists; choose a distinct name.");
    assertRegionCapacity(this.state.regions.length);
    const value = csvQuantity(data, row, column, name, unit),
      edit = new PageEdit(this.state),
      next = edit.page,
      id = `region-${crypto.randomUUID()}`;
    next.regions = [
      ...next.regions,
      {
        id,
        text: value.text,
        mathVersion: 3,
        source: { dataset, row, column, raw: value.raw, unit: value.unit },
      },
    ];
    edit.layout[id] = at;
    const parent = modelParent(next, dataset);
    if (parent) edit.model(parent)?.members.push(id);
    this.apply(next, true);
    return id;
  }
  bindDataset(
    binding: DatasetComputation,
    at?: Point,
    review?: DatasetState,
  ): string {
    if (review) {
      const checked = checkedDatasetRequest(review);
      if (!checked || !matchesDatasetReview(this.state, binding, checked))
        throw Error(
          "The dataset mapping changed. Review the current calculation before connecting.",
        );
    } else evaluateDataset(this.state, binding);
    if ((this.state.dataRelations?.length || 0) >= 16)
      throw Error("This experiment supports up to 16 dataset relationships.");
    const edit = new PageEdit(this.state),
      next = edit.page,
      id = `data-relation-${crypto.randomUUID()}`;
    next.dataRelations = [
      ...(next.dataRelations || []),
      { ...clone(binding), id },
    ];
    edit.layout[id] = at || { x: 650, y: 420 };
    const parent = modelParent(next, binding.output);
    if (parent) edit.model(parent)?.members.push(id);
    this.apply(next);
    return id;
  }
  removeDatasetRelation(id: string) {
    const edit = new PageEdit(this.state),
      next = edit.page;
    next.dataRelations = next.dataRelations?.filter((r) => r.id !== id);
    delete edit.layout[id];
    for (const model of next.models || []) {
      if (![...model.members, ...model.inputs, ...model.outputs].includes(id))
        continue;
      const changed = edit.model(model.id)!;
      changed.members = model.members.filter((m) => m !== id);
      changed.inputs = model.inputs.filter((m) => m !== id);
      changed.outputs = model.outputs.filter((m) => m !== id);
    }
    this.apply(next);
  }
  discardEmpty() {
    if (!this.cursors.length) return;
    this.clearCursors();
    this.emit();
  }
  write(
    id: string,
    text: string,
    continueBelow = false,
    bindings?: Record<string, string>,
  ): { ok: boolean; error?: string; next?: string } {
    if (text.length > 5000)
      return { ok: false, error: "Keep this region under 5,000 characters." };
    if (
      text.trim() &&
      !this.documentOwner.page.regions.some((r) => r.id === id) &&
      this.documentOwner.page.regions.length >= MAX_PAGE_REGIONS
    )
      return {
        ok: false,
        error: `This workspace supports up to ${MAX_PAGE_REGIONS} regions.`,
      };
    const edit = new PageEdit(this.state),
      next = edit.page,
      region = edit.region(id);
    if (!region) return { ok: false, error: "This region no longer exists." };
    if (region.indexedBinding)
      return {
        ok: false,
        error: "Edit this quantity from the source CSV binding controls.",
      };
    if (region.indexedCsv)
      return {
        ok: false,
        error: "Use the CSV source controls to update this dataset.",
      };
    if (region.liveView)
      return {
        ok: false,
        error: "Edit this live view using its panel controls.",
      };
    const context = edit.context(next.active)!;
    const previousText = effective(next).find((r) => r.id === id)?.text;
    if (
      region.mathVersion === 3 &&
      text !== previousText &&
      /(?:lb|nmi)\b/.test(text)
    ) {
      const p = project(this.state);
      text = authoredUnitSuffixes(
        text,
        (name) =>
          !!(
            p.sources[name]?.length ||
            bindings?.[name] ||
            next.links?.[id]?.[name]
          ),
      );
      if (text.length > 5000)
        return { ok: false, error: "Keep this region under 5,000 characters." };
    }
    const unchanged = previousText === text;
    if (
      !unchanged &&
      context.id !== "original" &&
      !!previousText?.trim() &&
      (mathematical(text, region.mathVersion ?? 1) ||
        mathematical(previousText || "", region.mathVersion ?? 1))
    ) {
      const p = project(next);
      const before = p.statements.get(id);
      try {
        const after = parse(text.trim(), id, region.mathVersion ?? 1),
          original = before && p.solved.values.get(before.name);
        const linkedBefore =
          before?.expression.kind === "name" &&
          next.links?.[id]?.[before.expression.name];
        const linkedAfter =
          after.expression.kind === "name" &&
          (bindings?.[after.expression.name] ||
            next.links?.[id]?.[after.expression.name]);
        if (
          !before ||
          before.relation !== "=" ||
          (references(before.expression).length && !linkedBefore) ||
          after.name !== before.name ||
          after.relation !== "=" ||
          (references(after.expression).length && !linkedAfter)
        )
          throw Error(
            "This alternative changes assigned assumptions. Edit shared relationships in Original.",
          );
        let q: Quantity | undefined;
        if (linkedAfter) {
          context.overrides[id] = text;
          Object.assign(edit.links(id), bindings);
          const trial = project(next);
          if (trial.errors.has(id)) throw Error(trial.errors.get(id));
          q = trial.solved.values.get(after.name);
        } else
          q = calculate([
            {
              id,
              text: text.trim(),
              x: 0,
              y: 0,
              ...(region.mathVersion
                ? { mathVersion: region.mathVersion }
                : {}),
            },
          ]).values.get(after.name);
        if (!q || !original || !compatibleQuantity(q, original))
          throw Error(
            "Keep the assumption's quantity and unit dimensions. The original is unchanged.",
          );
        context.overrides[id] = text;
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    } else if (!unchanged) {
      region.text = text;
      // Original definitions are authoritative. Imported snapshots must not
      // silently mask a later accepted edit; alternative snapshots stay intact.
      if (context.id === "original") {
        delete context.base[id];
        delete context.overrides[id];
      }
    }
    if (bindings) Object.assign(edit.links(id), clone(bindings));
    // Removing the last authored occurrence releases its old prose link. Keep
    // links still present in a frozen scenario, and never discard unchecked input.
    const priorLinks = this.state.links?.[id];
    if (
      priorLinks &&
      !unchanged &&
      !mathematical(text, region.mathVersion ?? 1)
    ) {
      const used = new Set(
        [
          region.text,
          ...next.contexts.flatMap((c) => [c.base[id], c.overrides[id]]),
        ].flatMap((t) =>
          t ? noteReferences(t, priorLinks).map((r) => r.alias) : [],
        ),
      );
      for (const [alias, target] of Object.entries(priorLinks))
        if (!used.has(alias) && next.links?.[id]?.[alias] === target)
          delete edit.links(id)[alias];
      if (
        !Object.keys(next.links![id]).length &&
        next.links !== this.state.links
      )
        delete next.links![id];
    }
    try {
      const after = parse(text, id, region.mathVersion ?? 1);
      const before = project(this.state).statements.get(id);
      if (
        context.id === "original" &&
        before?.relation === "=" &&
        after.relation === "=" &&
        before.name !== after.name
      ) {
        const previous = project(this.state);
        if (previous.sources[after.name]?.some((source) => source !== id))
          return {
            ok: false,
            error: `A definition named ${after.name} already exists. Choose another name.`,
          };
        const replace = (value: string, from: string) =>
          value.replace(
            new RegExp(`(?<![A-Za-z_0-9])${from}(?![A-Za-z_0-9])`, "g"),
            after.name,
          );
        for (const r of next.regions) {
          // Prose displays the current source name by ID; rewriting its aliases
          // could capture an unrelated word or an unlinked {{token}} on rename.
          if (previous.kinds[r.id] === "note") continue;
          const aliases = new Set(
            Object.entries({
              ...previous.bindings[r.id],
              ...this.state.links?.[r.id],
            })
              .filter(([, source]) => source === id)
              .map(([name]) => name),
          );
          for (const alias of aliases) {
            if (r.id !== id) {
              const changed = edit.region(r.id)!;
              changed.text = replace(changed.text, alias);
            }
            const links = edit.links(r.id);
            delete links[alias];
            links[after.name] = id;
            for (const c of next.contexts)
              for (const key of ["base", "overrides"] as const)
                if (c[key][r.id]) {
                  const entries = edit.context(c.id)![key];
                  entries[r.id] = replace(entries[r.id], alias);
                }
          }
        }
        for (const c of next.contexts)
          for (const key of ["base", "overrides"] as const)
            if (c[key][id])
              edit.context(c.id)![key][id] = replace(c[key][id], before.name);
      }
    } catch {
      /* Unfinished source keeps its bindings until it can be parsed again. */
    }
    let nextId: string | undefined;
    if (continueBelow && text.trim()) {
      const index = next.regions.findIndex((r) => r.id === id);
      if (
        next.regions[index + 1]?.text === "" &&
        modelParent(next, next.regions[index + 1].id) === modelParent(next, id)
      )
        nextId = next.regions[index + 1].id;
      else {
        nextId = `region-${crypto.randomUUID()}`;
        next.regions.splice(index + 1, 0, {
          id: nextId,
          text: "",
          mathVersion: 3,
        });
      }
      // A manually positioned first line can anchor the normal flowing column.
      // Its successors need the rendered height of fractions and multiline notes.
      const startsFlow =
        index === 0 &&
        !modelParent(next, id) &&
        next.layout[id]?.x === next.origin.x &&
        next.layout[id]?.y === next.origin.y &&
        !next.layout[nextId];
      if (next.layout[id] && !startsFlow) {
        const at = next.layout[id],
          scope = modelParent(next, id),
          current = positions(this.state);
        const occupied = this.state.regions
          .filter(
            (r) =>
              r.id !== id &&
              r.id !== nextId &&
              modelParent(this.state, r.id) === scope,
          )
          .map((r) => ({
            ...current[r.id],
            width: 500,
            height: regionAdvance(r.text) - 16,
          }));
        markAutomatic(next, [nextId], true);
        edit.layout[nextId] = freeRegionPosition(
          { x: at.x, y: at.y + regionAdvance(text) },
          REGION_STEP,
          occupied,
        );
      }
      if (nextId && !next.models?.some((m) => m.members.includes(nextId!))) {
        const parent = modelParent(next, id);
        if (parent) edit.model(parent)?.members.push(nextId);
      }
    }
    try {
      this.apply(next, semanticKey(next) !== semanticKey(this.state));
      if (!text.trim()) this.discardEmpty();
      return { ok: true, next: nextId };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }
  connect(
    edit: ConnectionEdit,
    undo?: () => void,
  ): { ok: boolean; error?: string } {
    try {
      if (
        edit.context !== this.state.active ||
        edit.key !== semanticKey(this.state)
      )
        throw Error("The model changed. Review this connection again.");
      const before = project(this.state),
        source = before.statements.get(edit.source),
        target = before.statements.get(edit.target);
      if (
        !source ||
        !target ||
        source.relation !== "=" ||
        before.errors.has(edit.source) ||
        before.sources[source.name]?.length !== 1 ||
        edit.source === edit.target
      )
        throw Error("Choose a resolved, unambiguous source.");
      if (ancestors(before, edit.source).includes(edit.target))
        throw Error(
          "This source already depends on the target; the link would create a cycle.",
        );
      const candidate = new PageEdit(this.state),
        next = candidate.page,
        c = candidate.context(next.active)!;
      if (c.id === "original") candidate.region(edit.target)!.text = edit.text;
      else c.overrides[edit.target] = edit.text;
      const parsed = parse(
        edit.text,
        undefined,
        candidate.region(edit.target)!.mathVersion ?? 1,
      );
      if (
        edit.alias !== source.name ||
        (parsed.relation === "=" && parsed.name !== target.name)
      )
        throw Error("The proposed reference no longer matches its objects.");
      candidate.links(edit.target)[edit.alias] = edit.source;
      const after = project(next),
        q = before.solved.values.get(target.name),
        replacement = after.solved.values.get(parsed.name);
      if (
        after.errors.has(edit.target) &&
        !remainsUnresolved(before, after, edit.target)
      )
        throw Error(after.errors.get(edit.target));
      if (
        parsed.relation === "=" &&
        q &&
        replacement &&
        !compatibleQuantity(q, replacement)
      )
        throw Error("The connection has incompatible units.");
      for (const [id, error] of after.errors)
        if (
          !before.errors.has(id) &&
          ancestors(after, id).includes(edit.target)
        )
          throw Error(error);
      this.apply(next, semanticKey(next) !== semanticKey(this.state), undo);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  evaluate() {
    if (this.staging) return;
    this.recent.record(this.currentCalculation(), this.document);
    this.emit();
  }
  private convertPlotLimits(edit: PageEdit, id: string, unit?: string) {
    const before = this.state.regions.find((r) => r.id === id)?.displayUnit;
    if (before === unit) return;
    for (const plot of this.state.plots) {
      if (plot.output !== id || !plot.view?.yRange) continue;
      const q = responseQuantity(project(this.state), id);
      if (!q) continue;
      const yRange = convertedRange(plot.view.yRange, q, before, unit);
      if (plot.view.yScale && yRange[0] <= 0)
        throw Error("Choose positive limits for the logarithmic plot.");
      edit.plot(plot.id)!.view = { ...plot.view, yRange };
    }
  }
  setEquationDisplay(id: string, changes: EquationDisplayEdit) {
    const { mode, width, unit, numberFormat, worksheetFormat } = changes;
    validateFormatChange(numberFormat);
    validateFormatChange(worksheetFormat);
    if (
      [mode, width, unit, numberFormat, worksheetFormat].every(
        (v) => v === undefined,
      )
    )
      throw Error("Specify an equation display change.");
    if (mode !== undefined && !isEquationDisplayMode(mode))
      throw Error("Choose a valid equation display mode.");
    if (width !== undefined && width !== null && !isEquationWidth(width))
      throw Error("Choose a whole width from 120 to 1100, or Auto.");
    if (unit !== undefined && (typeof unit !== "string" || unit.length > 60))
      throw Error("Use a display unit up to 60 characters, or Automatic.");
    const p = project(this.state),
      s = p.statements.get(id),
      old = this.state.regions.find((r) => r.id === id);
    if (
      !old ||
      old.data ||
      old.external ||
      s?.relation !== "=" ||
      this.state.dataRelations?.some((relation) => relation.output === id)
    )
      throw Error("Choose a scalar equation or quantity.");
    if (mode === "name-value" && s.anonymous)
      throw Error("An unnamed result has no name to display.");
    const edit = new PageEdit(this.state),
      region = edit.region(id)!;
    if (numberFormat === null) delete region.numberFormat;
    else if (numberFormat) region.numberFormat = { ...numberFormat };
    if (worksheetFormat === null) delete edit.page.numberFormat;
    else if (worksheetFormat) edit.page.numberFormat = { ...worksheetFormat };
    if (mode === "full") delete region.equationDisplay;
    else if (mode !== undefined) region.equationDisplay = mode;
    if (width === null) delete region.equationWidth;
    else if (width !== undefined) region.equationWidth = width;
    if (unit !== undefined) {
      const label = unit.trim();
      if (label) {
        const quantity = responseQuantity(p, id);
        if (!quantity)
          throw Error("Resolve this result before setting its display unit.");
        worksheetDisplayUnit(quantity, label);
        region.displayUnit = label;
      } else delete region.displayUnit;
      this.convertPlotLimits(edit, id, region.displayUnit);
    }
    if (
      old.numberFormat?.mode !== region.numberFormat?.mode ||
      old.numberFormat?.digits !== region.numberFormat?.digits ||
      this.state.numberFormat?.mode !== edit.page.numberFormat?.mode ||
      this.state.numberFormat?.digits !== edit.page.numberFormat?.digits ||
      old.equationDisplay !== region.equationDisplay ||
      old.equationWidth !== region.equationWidth ||
      old.displayUnit !== region.displayUnit
    )
      this.apply(edit.page);
  }
  setResultDisplayUnit(id: string, value: string) {
    const edit = new PageEdit(this.state),
      region = edit.region(id);
    if (!region) throw Error("This result is no longer available.");
    const unit = value.trim();
    if (unit) {
      const quantity = responseQuantity(project(this.state), id);
      if (!quantity)
        throw Error("Resolve this result before setting its display unit.");
      worksheetDisplayUnit(quantity, unit);
      region.displayUnit = unit;
    } else delete region.displayUnit;
    this.convertPlotLimits(edit, id, region.displayUnit);
    if (
      this.state.regions.find((r) => r.id === id)?.displayUnit !==
      region.displayUnit
    )
      this.apply(edit.page);
  }
  setQuantitySpec(id: string, changes: QuantitySpecEdit | null) {
    const old = this.state.regions.find((r) => r.id === id);
    const p = project(this.state);
    const s = p.statements.get(id);
    if (
      !old ||
      old.data ||
      old.indexedCsv ||
      old.external ||
      old.liveView ||
      s?.relation !== "="
    ) {
      throw Error("Choose a scalar quantity or equation.");
    }
    const edit = new PageEdit(this.state);
    const region = edit.region(id)!;
    if (changes === null) {
      delete region.quantity;
    } else {
      if (typeof changes !== "object" || Array.isArray(changes)) {
        throw Error("Specify a quantity metadata object or null.");
      }
      const allowed = new Set([
        "role",
        "low",
        "high",
        "changeCost",
        "provenance",
        "sourceNote",
      ]);
      for (const k of Object.keys(changes)) {
        if (!allowed.has(k)) {
          throw Error(
            `Unknown quantity metadata field "${k}". Expected role, low, high, changeCost, provenance, or sourceNote.`,
          );
        }
      }
      if (
        changes.role === undefined &&
        changes.low === undefined &&
        changes.high === undefined &&
        changes.changeCost === undefined &&
        changes.provenance === undefined &&
        changes.sourceNote === undefined
      ) {
        throw Error(
          "Specify a role, low, high, changeCost, provenance, or sourceNote change.",
        );
      }
      const merged: QuantitySpec = { ...(old.quantity ?? {}) };
      if (changes.role === null) delete merged.role;
      else if (changes.role !== undefined) merged.role = changes.role;
      if (changes.low === null) delete merged.low;
      else if (changes.low !== undefined) merged.low = changes.low;
      if (changes.high === null) delete merged.high;
      else if (changes.high !== undefined) merged.high = changes.high;
      if (changes.changeCost === null) delete merged.changeCost;
      else if (changes.changeCost !== undefined)
        merged.changeCost = changes.changeCost;
      if (changes.provenance === null) delete merged.provenance;
      else if (changes.provenance !== undefined)
        merged.provenance = changes.provenance;
      if (changes.sourceNote === null) delete merged.sourceNote;
      else if (changes.sourceNote !== undefined)
        merged.sourceNote = changes.sourceNote;
      const normalized = normalizeQuantitySpec(merged);
      if (normalized) region.quantity = normalized;
      else delete region.quantity;
    }
    if (!sameJson(old.quantity ?? null, region.quantity ?? null)) {
      this.apply(edit.page);
    }
  }
  configurePlot(id: string, settings: PlotSettings) {
    const current = this.state.plots.find((p) => p.id === id);
    if (!current) throw Error("Choose an existing worksheet plot.");
    const next = configuredPlot(this.state, current, settings);
    if (sameJson(current, next)) return;
    const edit = new PageEdit(this.state);
    edit.page.plots = this.state.plots.map((p) => (p.id === id ? next : p));
    this.apply(edit.page);
  }
  setPlotOutputs(
    id: string,
    extras: readonly string[],
    lineColors?: Readonly<Record<string, string>>,
  ) {
    const edit = new PageEdit(this.state),
      plot = edit.plot(id);
    if (!plot) throw Error("This plot is no longer available.");
    this.validatePlotOutputs(project(this.state), plot, extras);
    if (extras.length) plot.extraOutputs = [...extras];
    else delete plot.extraOutputs;
    const outputs = plotOutputs(plot);
    if (plot.view?.marks) {
      const marks = Object.fromEntries(
        Object.entries(plot.view.marks).filter(([output]) =>
          outputs.includes(output),
        ),
      );
      plot.view = { ...plot.view, marks };
      if (!Object.keys(marks).length) delete plot.view.marks;
    }
    this.assignPlotColors(
      plot,
      lineColors ??
        Object.fromEntries(
          Object.entries(plot.lineColors ?? {}).filter(([output]) =>
            outputs.includes(output),
          ),
        ),
    );
    if (
      !sameJson(
        plot,
        this.state.plots.find((p) => p.id === id),
      )
    )
      this.apply(edit.page);
  }
  setPlotMathFolded(id: string, folded: boolean) {
    if (typeof folded !== "boolean")
      throw Error("Choose true or false for folded.");
    const edit = new PageEdit(this.state),
      plot = edit.plot(id);
    if (!plot) throw Error("Choose an existing worksheet plot.");
    if (!!plot.mathFolded === folded) return;
    if (folded) plot.mathFolded = true;
    else delete plot.mathFolded;
    this.apply(edit.page);
  }
  setPlotLineColor(id: string, output: string, color: string | null) {
    const edit = new PageEdit(this.state),
      plot = edit.plot(id);
    if (!plot) throw Error("This plot is no longer available.");
    if (!plotOutputs(plot).includes(output))
      throw Error("Choose an output on this plot.");
    if (color !== null && !isResponseColor(color))
      throw Error("Use a hex color such as #56d3be, or reset to the default.");
    const colors =
      color === null
        ? { ...plot.lineColors }
        : { ...plot.lineColors, [output]: color };
    if (color === null) delete colors[output];
    this.assignPlotColors(plot, colors);
    if (
      !sameJson(
        plot,
        this.state.plots.find((p) => p.id === id),
      )
    )
      this.apply(edit.page);
  }
  private assignPlotColors(
    plot: Plot,
    colors: Readonly<Record<string, string>>,
  ) {
    if (!validPlotColors(plot, colors))
      throw Error("Set hex colors only for outputs on this plot.");
    const entries = Object.entries(colors);
    if (entries.length)
      plot.lineColors = Object.fromEntries(
        entries.map(([id, color]) => [id, color.toLowerCase()]),
      );
    else delete plot.lineColors;
  }
  private validatePlotOutputs(
    p: Projection,
    plot: Pick<Plot, "input" | "output" | "extraOutputs" | "view">,
    extras: readonly string[],
  ) {
    if (new Set(extras).size !== extras.length)
      throw Error("Choose distinct lines per plot.");
    if (
      extras.some(
        (output) =>
          !plot.extraOutputs?.includes(output) &&
          !canAddResponseOutput(p, plot, output),
      )
    )
      throw Error(
        "Choose equations that use this input and have units compatible with the first line.",
      );
  }
  addPlot(
    output: string,
    input: string,
    extraOutputs: readonly string[] = [],
  ): string {
    if (this.state.plots.length >= 16)
      throw Error("This workspace supports up to 16 plots.");
    const p = project(this.state),
      s = p.statements.get(input),
      value = s && p.solved.values.get(s.name);
    if (!value || !ancestors(p, output).includes(input))
      throw Error("Choose a resolved assigned quantity used by this equation.");
    if (references(s!.expression).length)
      throw Error(
        "This sweep varies an assigned quantity, not a computed output.",
      );
    const edit = new PageEdit(this.state),
      next = edit.page,
      id = `plot-${crypto.randomUUID()}`;
    this.validatePlotOutputs(p, { input, output }, extraOutputs);
    const center = value.value,
      delta = Math.abs(value.absolute ? center - 273.15 : center) * 0.65 || 1;
    const sourceY = positions(next)[output].y;
    const occupied = next.plots.filter(
      (plot) => Math.abs(positions(next)[plot.id].y - sourceY) < 320,
    ).length;
    next.plots = [
      ...next.plots,
      {
        id,
        output,
        input,
        ...(extraOutputs.length ? { extraOutputs: [...extraOutputs] } : {}),
        low: center - delta,
        high: center + delta,
        width: 500,
        height: 325,
        ...(occupied
          ? { at: { x: next.origin.x + 555, y: sourceY + occupied * 345 } }
          : {}),
      },
    ];
    if (occupied) markAutomatic(next, [id], true);
    // A plot spanning several components belongs with their common assembly.
    // Putting it inside the response model would hide it and add spurious
    // input ports for every other component used by the plot.
    const path = (key: string) => modelPath(next, modelParent(next, key));
    const paths = [input, ...extraOutputs].map(path);
    const outputPath = path(output);
    const outside = outputPath.findIndex((m, i) =>
      paths.some((path) => path[i]?.id !== m.id),
    );
    const parent = outside === -1 ? outputPath.at(-1) : outputPath[outside - 1];
    if (parent) edit.model(parent.id)?.members.push(id);
    if (outside !== -1) {
      const start = next.layout[outputPath[outside].id] ?? next.origin;
      next.plots.at(-1)!.at = freeRegionPosition(
        start,
        325,
        worksheetObstacles(this.state, this.document, parent?.id),
      );
      markAutomatic(next, [id], true);
    }
    this.apply(next);
    return id;
  }
  deletePlot(id: string) {
    if (!this.state.plots.some((plot) => plot.id === id))
      throw Error("Choose an existing worksheet plot to remove.");
    const blockers = worksheetDeletionReferences(
      this.state,
      this.artifacts,
      new Set([id]),
    );
    if (blockers.length)
      throw new DeletionBlocked(
        blockers,
        blockers.some((b) => b.kind === "Live view")
          ? "Remove the linked panel before deleting this plot."
          : "This plot is used as a model exterior. Change that view before removing it.",
      );
    this.atomic((staged) => {
      const plotIds = new Set([
        id,
        ...[...staged.document.views.entries()]
          .filter(([, view]) => view.reference.item === "plot:" + id)
          .map(([viewId]) => viewId),
      ]);
      const strip = <T extends CanvasScene | Viewpoint>(scene: T): T => {
        const removed = new Set(plotIds);
        const tools = scene.tools.filter((tool) => {
          if (!plotIds.has(tool.object)) return true;
          removed.add(tool.id);
          return false;
        });
        const entries = <V>(source: Readonly<Record<string, V>>) =>
          Object.fromEntries(
            Object.entries(source).filter(([target]) => !removed.has(target)),
          );
        return {
          ...scene,
          tools,
          groups: removeGroupMembers(scene.groups, removed),
          ...(scene.closed
            ? { closed: scene.closed.filter((target) => !removed.has(target)) }
            : {}),
          ...(scene.pins ? { pins: entries(scene.pins) } : {}),
          ...("positions" in scene
            ? { positions: entries(scene.positions) }
            : {}),
        };
      };
      const scene = staged.scene;
      const nextScene = {
        ...strip(scene),
        viewpoints: scene.viewpoints.map(strip),
      };
      if (!sameJson(scene, nextScene)) staged.setScene(nextScene);
      const edit = new PageEdit(staged.state);
      edit.page.plots = edit.page.plots.filter((plot) => plot.id !== id);
      markAutomatic(edit.page, [id], false);
      if (Object.hasOwn(edit.page.layout, id)) delete edit.layout[id];
      for (const model of edit.page.models || [])
        if (model.members.includes(id))
          edit.model(model.id)!.members = model.members.filter(
            (member) => member !== id,
          );
      staged.apply(edit.page);
    });
  }
  /** Save a snapshot of assigned inputs without switching the working design.
   * Relationships stay shared, just as they do for Vary and Keep. */
  saveScenario(
    name: string,
    inputs: readonly { region: string; text: string }[],
    options: { inherit?: boolean } = {},
  ) {
    const label = name.trim();
    if (!label || name.length > 80 || /[\r\n]/.test(name))
      throw Error("Choose a name of 1–80 characters on one line.");
    if (
      this.state.contexts.some(
        (c) => c.label.trim().toLowerCase() === label.toLowerCase(),
      )
    )
      throw Error("Choose a different name for this alternative.");
    if (new Set(inputs.map((i) => i.region)).size !== inputs.length)
      throw Error("Choose distinct assigned inputs.");
    return this.withDraft((staged) => {
      const before = project(this.state);
      const id = staged.branch(options);
      for (const { region, text } of inputs) {
        const source = this.state.regions.find((r) => r.id === region);
        if (
          !source ||
          source.source ||
          source.external ||
          source.data ||
          before.kinds[region] !== "quantity" ||
          before.errors.has(region) ||
          !text.trim()
        )
          throw Error("Choose a resolved, editable assigned input.");
        const result = staged.write(region, text);
        if (!result.ok) throw Error(result.error);
      }
      const after = project(staged.state);
      if (
        inputs.some(
          ({ region }) =>
            after.kinds[region] !== "quantity" ||
            after.errors.has(region) ||
            [...after.errors.keys()].some((key) =>
              ancestors(after, key).includes(region),
            ),
        )
      )
        throw Error(
          "Resolve the affected calculation before keeping an alternative.",
        );
      this.apply(
        {
          ...staged.state,
          active: this.state.active,
          contexts: staged.state.contexts.map((c) =>
            c.id === id ? { ...c, label } : c,
          ),
        },
        true,
      );
      return id;
    });
  }
  /** Promote compatible assumptions in one publication. Preserve the saved
   * scenario, authored equations, and all other scenarios. */
  promoteScenario(id: string) {
    const source = this.state.contexts.find((c) => c.id === id);
    if (!source || id === "original")
      throw Error("Choose a saved alternative.");
    if (architectureRoutes(this.state, id).length)
      throw Error(
        "Select this architecture to work with its connections. Promotion to Original only copies input values.",
      );
    this.withDraft((staged) => {
      staged.switchContext("original");
      const current = project(staged.state);
      const candidate = project(this.state, id);
      const changed = this.state.regions.filter(
        (r) => current.texts[r.id] !== candidate.texts[r.id],
      );
      for (const row of changed) {
        const key = row.id;
        const a = current.statements.get(key),
          b = candidate.statements.get(key);
        const old = a && current.solved.values.get(a.name),
          next = b && candidate.solved.values.get(b.name);
        if (
          row.source ||
          row.data ||
          row.external ||
          !a ||
          !b ||
          !old ||
          !next ||
          a.name !== b.name ||
          current.kinds[key] !== "quantity" ||
          candidate.kinds[key] !== "quantity" ||
          current.errors.has(key) ||
          candidate.errors.has(key) ||
          !compatibleQuantity(old, next)
        )
          throw Error(
            "This alternative no longer matches the original input names or units.",
          );
        const result = staged.write(key, candidate.texts[key]);
        if (!result.ok) throw Error(result.error);
      }
      const after = project(staged.state);
      if (
        changed.some(
          (r) =>
            after.errors.has(r.id) ||
            [...after.errors.keys()].some((key) =>
              ancestors(after, key).includes(r.id),
            ),
        )
      )
        throw Error(
          "Resolve the affected calculation before promoting this alternative.",
        );
      this.apply(staged.state, true);
    });
  }
  saveArchitecture(request: ArchitectureRequest) {
    const next = planArchitecture(this.state, request);
    this.apply(next, true);
    return next.active;
  }
  /** An alternative keeps its own copy of every assigned input, so later design
   * changes do not alter it. A corner (`inherit`) is the same design under other
   * conditions: it stores only what differs and follows Original for the rest. */
  branch(options: { inherit?: boolean } = {}): string {
    const next = new PageEdit(this.state).page;
    const id = `alternative-${crypto.randomUUID()}`;
    const context = branchContext(
      this.state,
      id,
      `${options.inherit ? "Corner" : "Alternative"} ${next.contexts.length}`,
    );
    if (options.inherit) {
      const active = this.state.contexts.find((c) => c.id === next.active)!;
      context.overrides = { ...active.overrides, ...context.overrides };
      context.base = active.id === "original" ? {} : { ...active.base };
    }
    next.contexts = [...next.contexts, context];
    next.active = id;
    this.apply(next, true);
    return id;
  }
  /** Turn a saved alternative into a corner that follows Original's design. */
  inheritScenario(id: string) {
    const source = this.state.contexts.find((c) => c.id === id);
    if (!source || id === "original")
      throw Error("Choose a saved scenario other than Original.");
    const next = new PageEdit(this.state).page;
    next.contexts = next.contexts.map((c) =>
      c.id === id ? { ...c, base: {} } : c,
    );
    this.apply(next);
  }
  switchContext(id: string) {
    if (!this.state.contexts.some((c) => c.id === id)) return;
    this.apply({ ...this.state, active: id });
  }
  /** Stage a proposed scalar change in a new context, then publish once. */
  branchValue(input: string, text: string): string {
    return this.withDraft((staged) => {
      const before = project(this.state);
      if (before.kinds[input] !== "quantity" || before.errors.has(input))
        throw Error("Choose a resolved assigned quantity to explore.");
      const context = staged.branch();
      const result = staged.write(input, text);
      if (!result.ok) throw Error(result.error);
      const after = project(staged.state);
      if (
        [...after.errors].some(
          ([id]) => id === input || ancestors(after, id).includes(input),
        )
      )
        throw Error(
          "Resolve the affected calculation before keeping an alternative.",
        );
      this.apply(staged.state, true);
      return context;
    });
  }
  keepAlternative(
    input: string,
    text: string,
    expected: { context: string; key: string },
  ): string {
    if (
      expected.context !== this.state.active ||
      expected.key !== semanticKey(this.state)
    )
      throw Error("The model changed. Review this alternative again.");
    const before = project(this.state),
      baseline = this.state.active;
    return this.atomic((staged) => {
      const context = staged.branchValue(input, text);
      staged.setArtifacts((items) =>
        items.map((a) =>
          a.input === input || ancestors(before, a.output).includes(input)
            ? { ...a, compareContext: baseline, comparing: true }
            : a,
        ),
      );
      return context;
    });
  }
  branchEdit(input: string, before: Page): string {
    const current = project(this.state),
      baseline = project(before);
    const prior = baseline.statements.get(input),
      assigned = current.statements.get(input);
    const q = assigned && current.solved.values.get(assigned.name);
    const previous = prior && baseline.solved.values.get(prior.name);
    if (
      before.active !== this.state.active ||
      !q ||
      !previous ||
      current.kinds[input] !== "quantity" ||
      baseline.kinds[input] !== "quantity" ||
      assigned!.name !== prior!.name ||
      !compatibleQuantity(q, previous) ||
      !sameJson(
        effective(before).filter((r) => r.id !== input),
        effective(this.state).filter((r) => r.id !== input),
      )
    )
      throw Error(
        "The model changed; compare only the compatible quantity edit just made.",
      );
    const edit = new PageEdit(this.state),
      next = edit.page,
      text = current.texts[input];
    const source = edit.context(next.active)!;
    if (source.id === "original")
      edit.region(input)!.text = baseline.texts[input];
    else {
      const earlier = before.contexts.find((c) => c.id === before.active)!;
      source.base = clone(earlier.base);
      source.overrides = clone(earlier.overrides);
    }
    const p = project(next),
      base: Record<string, string> = {};
    for (const r of effective(next))
      if (
        !r.indexedBinding &&
        p.kinds[r.id] === "quantity" &&
        !p.errors.has(r.id)
      )
        base[r.id] = r.text;
    const id = `alternative-${crypto.randomUUID()}`;
    next.contexts = [
      ...next.contexts,
      {
        id,
        label: `Alternative ${next.contexts.length}`,
        base,
        overrides: { [input]: text },
      },
    ];
    next.active = id;
    this.apply(next, true);
    return id;
  }
  move(id: string, at: Point, automatic = false) {
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
    const edit = new PageEdit(this.state),
      next = edit.page,
      plot = edit.plot(id);
    if (plot) plot.at = at;
    else edit.layout[id] = at;
    markAutomatic(next, [id], automatic);
    this.apply(next);
  }
  planModelFromPlot(plot: string) {
    return planModelFromPlot(this.state, this.scene, this.artifacts, plot);
  }
  createModelFromPlot(plot: string, options: PlotModelOptions = {}) {
    const plan = this.planModelFromPlot(plot);
    const {
      id = `model-${crypto.randomUUID()}`,
      name = plan.name,
      inputs = plan.inputs,
      outputs = plan.outputs,
      at,
    } = options;
    if (typeof name !== "string" || !name.trim() || name.length > 80)
      throw Error("Choose a model name of 1–80 characters.");
    if (
      !Array.isArray(inputs) ||
      !Array.isArray(outputs) ||
      plan.requiredInputs.some((key) => !inputs.includes(key)) ||
      plan.requiredOutputs.some((key) => !outputs.includes(key))
    )
      throw Error(
        "Keep the plot input, response lines and crossing references exposed.",
      );
    if (
      at !== undefined &&
      (!at ||
        !Number.isFinite(at.x) ||
        !Number.isFinite(at.y) ||
        Math.abs(at.x) > 1e6 ||
        Math.abs(at.y) > 1e6)
    )
      throw Error("Choose finite canvas coordinates within ±1,000,000.");
    this.createWorksheetModel(
      {
        id,
        name: name.trim(),
        members: plan.members,
        inputs,
        outputs,
        presentation: {
          folded: true,
          primaryOutput: plan.primaryOutput,
          exploreInput: plan.exploreInput,
          exterior: { kind: "response", source: plot },
        },
      },
      at ?? positions(this.state)[plot],
      !at,
    );
    return id;
  }
  insertWorksheetComponent(request: WorksheetComponentRequest) {
    const { page, result } = planWorksheetComponent(this, request);
    markAutomatic(
      page,
      [result, ...result.upstream].flatMap((model) => [
        ...(model === result && request.at ? [] : [model.id]),
        ...page.models!.find((m) => m.id === model.id)!.members,
      ]),
      true,
    );
    this.apply(page, true);
    return result;
  }
  createWorksheetModel(model: NestedModel, at?: Point, automatic = !at) {
    const artifacts = this.artifacts;
    validateWorksheetInterface(this.state, model, artifacts);
    const members = new Set(model.members);
    const { tools, groups } = this.scene;
    const canonical = (id: string) => worksheetMemberId(id, artifacts, tools);
    if (model.members.some((id) => canonical(id) !== id))
      throw Error(
        "Choose the source object or artifact ID instead of its view or tool.",
      );
    for (const group of groups) {
      const ids = group.members.map(canonical);
      if (
        ids.some((id) => members.has(id)) &&
        !ids.every((id) => members.has(id))
      )
        throw Error(
          "Select the entire group or ungroup it before making a model.",
        );
    }
    this.makeModel(
      model,
      at ??
        positions(this.state)[model.members[0]] ??
        this.state.layout[model.members[0]] ??
        this.state.origin,
      this.modelRepresentationIds(artifacts),
      automatic,
    );
  }
  private modelRepresentationIds(artifacts = this.artifacts) {
    return artifacts.flatMap((a) => [
      a.id,
      ...(a.views ?? []).map((v) => v.id),
    ]);
  }
  setWorksheetModelFolded(id: string, folded: boolean) {
    if (typeof folded !== "boolean")
      throw Error("Choose true or false for folded.");
    const edit = new PageEdit(this.state);
    const model = edit.model(id);
    if (!model) throw Error("Choose an existing worksheet model.");
    if (!!model.presentation?.folded === folded) return;
    if (folded) model.presentation = { ...model.presentation, folded: true };
    else if (model.presentation) {
      delete model.presentation.folded;
      if (!Object.keys(model.presentation).length) delete model.presentation;
    }
    validateModelPresentation(model);
    this.apply(edit.page);
  }
  setModelVariants(
    id: string,
    variants: SubsystemVariant[],
    activeVariant?: string,
  ) {
    const existing = this.state.models?.find((m) => m.id === id);
    if (!existing) throw Error("Subsystem model not found.");
    const next = clone(this.state);
    const model = next.models!.find((m) => m.id === id)!;
    if (variants.length) {
      model.variants = clone(variants);
      model.activeVariant =
        activeVariant ??
        (model.activeVariant &&
        variants.some((v) => v.id === model.activeVariant)
          ? model.activeVariant
          : variants[0].id);
    } else {
      delete model.variants;
      delete model.activeVariant;
    }
    validateModels(next, this.modelRepresentationIds());
    this.apply(next);
  }
  switchModelVariant(id: string, variantId: string) {
    const existing = this.state.models?.find((m) => m.id === id);
    if (!existing) throw Error("Subsystem model not found.");
    const variant = existing.variants?.find((v) => v.id === variantId);
    if (!variant) throw Error("Subsystem variant not found.");
    this.atomic((staged) => {
      for (const [regionId, text] of Object.entries(variant.equations)) {
        const res = staged.write(regionId, text);
        if (!res.ok)
          throw Error(
            res.error || `Failed applying variant equation for ${regionId}.`,
          );
      }
      const next = clone(staged.state);
      const model = next.models!.find((m) => m.id === id)!;
      model.activeVariant = variant.id;
      validateModels(next, staged.modelRepresentationIds());
      staged.apply(next);
    });
  }
  private applyPlannedScopedModel<
    T extends {
      page: Page;
      modelId: string;
      prefix: string;
      name: string;
      inputs: Record<string, string>;
      outputs: Record<string, string>;
      members: string[];
    },
  >(planned: T) {
    validateModels(planned.page, this.modelRepresentationIds());
    this.apply(planned.page);
    return {
      modelId: planned.modelId,
      prefix: planned.prefix,
      name: planned.name,
      inputs: planned.inputs,
      outputs: planned.outputs,
      members: planned.members,
    };
  }
  instantiatePhysicsBlock(request: InstantiatePhysicsBlockRequest) {
    return this.applyPlannedScopedModel(
      planInstantiatePhysicsBlock(this.state, request),
    );
  }
  duplicateScopedModel(request: DuplicateScopedModelRequest) {
    return this.applyPlannedScopedModel(
      planDuplicateScopedModel(this.state, request),
    );
  }
  tidyCanvas() {
    const planned = planAutoTidyCanvas(this.state);
    if (planned.movedCount > 0) this.apply(planned.page);
    return { movedCount: planned.movedCount };
  }
  createCurveFromCsv(request: CsvCurveRequest) {
    const planned = planCsvInterpCurve(this.state, request);
    this.apply(planned.page);
    return {
      regionId: planned.regionId,
      outputName: planned.outputName,
      equationText: planned.equationText,
      knotCount: planned.knotCount,
      xRange: planned.xRange,
      yRange: planned.yRange,
    };
  }
  makeModel(
    model: NestedModel,
    at: Point,
    representations: string[] = [],
    automatic = false,
  ) {
    if (
      this.state.models?.some((m) => m.id === model.id) ||
      !model.name.trim() ||
      !model.members.length
    )
      throw Error("Choose content and a model name.");
    const parents = new Set(
      model.members.map((id) => modelParent(this.state, id)),
    );
    if (parents.size !== 1)
      throw Error("Choose content from one working scope.");
    const edit = new PageEdit(this.state),
      next = edit.page,
      parent = [...parents][0];
    const owner = parent ? edit.model(parent) : undefined;
    if (owner)
      owner.members = [
        ...owner.members.filter((id) => !model.members.includes(id)),
        model.id,
      ];
    next.models = [...(next.models || []), clone(model)];
    // Freeze existing coordinates at the scope boundary. Subsequent writing
    // flows within its owner instead of shifting another model's worksheet.
    const current = positions(this.state);
    for (const r of next.regions) edit.layout[r.id] = { ...current[r.id] };
    for (const p of next.plots) edit.plot(p.id)!.at = { ...current[p.id] };
    edit.layout[model.id] = at;
    markAutomatic(
      next,
      [
        ...next.regions
          .filter((r) => !this.state.layout[r.id])
          .map((r) => r.id),
        ...this.state.plots.filter((p) => !p.at).map((p) => p.id),
        ...(automatic ? [model.id] : []),
      ],
      true,
    );
    validateModels(next, representations);
    this.apply(next);
  }
  addModelMember(model: string | undefined, id: string) {
    if (!model || modelParent(this.state, id)) return;
    const edit = new PageEdit(this.state),
      next = edit.page,
      target = edit.model(model);
    if (target) {
      target.members.push(id);
      this.apply(next);
    }
  }
  exposeModel(id: string, inputs: string[], outputs: string[], name?: string) {
    const edit = new PageEdit(this.state),
      next = edit.page,
      model = edit.model(id);
    if (model) {
      if (name?.trim()) model.name = name.trim().slice(0, 80);
      model.inputs = [...inputs];
      model.outputs = [...outputs];
      if (
        model.presentation?.primaryOutput &&
        !outputs.includes(model.presentation.primaryOutput)
      )
        delete model.presentation.primaryOutput;
      if (
        model.presentation?.exploreInput &&
        !inputs.includes(model.presentation.exploreInput)
      )
        delete model.presentation.exploreInput;
      this.apply(next);
    }
  }
  styleModel(id: string, patch: ModelAppearancePatch) {
    const edit = new PageEdit(this.state),
      next = edit.page,
      model = edit.model(id);
    if (!model) throw Error("Choose an existing worksheet model.");
    const presentation = { ...model.presentation };
    if (patch.icon !== undefined) presentation.icon = patch.icon;
    if (patch.shape !== undefined) presentation.shape = patch.shape;
    if (patch.exterior !== undefined) {
      const { kind, source } = patch.exterior;
      if (
        source !== undefined &&
        (!exteriorNeedsSource(kind) ||
          !exteriorSources(next, model, kind).some((s) => s.id === source))
      )
        throw Error("Choose an available source for this model exterior.");
      presentation.exterior =
        source === undefined ? { kind } : { kind, source };
    }
    for (const key of ["primaryOutput", "exploreInput"] as const) {
      const value = patch[key];
      if (value === null) delete presentation[key];
      else if (value !== undefined) presentation[key] = value;
    }
    if (sameJson(presentation, model.presentation ?? {})) return;
    model.presentation = presentation;
    validateModelPresentation(model);
    this.apply(next);
  }
  /** Publish exactly the reviewed coordinates without converting a column
   * into a different worksheet order or moving an implicitly anchored plot. */
  applyWorkspaceLayout(placements: Record<string, Point>) {
    const ids = Object.keys(placements);
    if (!ids.length) return;
    const edit = new PageEdit(this.state);
    const positionsBefore = positions(this.state);
    const auto = new Set(this.state.autoLayout);
    const scene = this.scene;
    const grouped = new Set(scene.groups.flatMap((group) => group.members));
    const closed = new Set(scene.closed);
    const movable = new Set([
      ...this.state.regions
        .filter((r) => !r.data && !r.indexedCsv && !r.external && !r.liveView)
        .map((r) => r.id),
      ...(this.state.models ?? []).map((model) => model.id),
    ]);
    for (const [id, at] of Object.entries(placements)) {
      const plot = edit.plot(id);
      if (
        !Number.isFinite(at.x + at.y) ||
        Math.abs(at.x) + Math.abs(at.y) >= 1e12 ||
        grouped.has(id) ||
        closed.has(id) ||
        (!auto.has(id) && (plot?.at || this.state.layout[id])) ||
        (!plot && !movable.has(id))
      )
        throw Error("The layout contains an unavailable or fixed object.");
      if (plot) plot.at = at;
      else edit.layout[id] = at;
    }
    for (const plot of this.state.plots) {
      if (plot.at || placements[plot.id] || !placements[plot.output]) continue;
      edit.plot(plot.id)!.at = positionsBefore[plot.id];
      ids.push(plot.id);
    }
    // A row without a saved position follows the rows before it. Now that those are
    // placed it would slide away, so it keeps the place this layout left it in.
    for (const { id, text } of this.state.regions) {
      if (
        this.state.layout[id] ||
        placements[id] ||
        !text.trim() ||
        !movable.has(id) ||
        grouped.has(id) ||
        modelParent(this.state, id)
      )
        continue;
      edit.layout[id] = positionsBefore[id];
      ids.push(id);
    }
    markAutomatic(edit.page, ids, true);
    this.apply(edit.page);
  }
  arrange(
    placements: Record<string, Point>,
    checkpoint = false,
    undo?: () => void,
  ) {
    if (Object.values(placements).some((p) => !Number.isFinite(p.x + p.y)))
      return;
    const viewCommands: Command[] = [...this.document.views.entries()].flatMap(
      ([id, view]) => {
        const at = placements[id];
        return at && (at.x !== view.x || at.y !== view.y)
          ? [{ kind: "view" as const, view: { ...view, ...at } }]
          : [];
      },
    );
    if (viewCommands.length) {
      this.atomic((staged) => {
        staged.applyCommands(viewCommands);
        staged.arrange(placements, checkpoint);
      }, undo);
      return;
    }
    const edit = new PageEdit(this.state),
      next = edit.page;
    for (const [id, at] of Object.entries(placements)) {
      const plot = edit.plot(id);
      if (plot) plot.at = at;
      else if (
        next.regions.some((r) => r.id === id) ||
        next.dataRelations?.some((r) => r.id === id) ||
        next.models?.some((m) => m.id === id)
      )
        edit.layout[id] = at;
    }
    if (next.regions.length === 1 && placements[next.regions[0].id])
      next.origin = placements[next.regions[0].id];
    if (next.autoLayout) markAutomatic(next, Object.keys(placements), false);
    // Explicit placements remain fixed even when the entire selection happens
    // to share an x coordinate. Stack is the explicit return to flowing rows.
    this.apply(next, false, undo);
  }
  resize(id: string, width: number, height: number) {
    const edit = new PageEdit(this.state),
      next = edit.page,
      plot = edit.plot(id);
    if (!plot || !Number.isFinite(width + height)) return;
    plot.width = Math.max(320, Math.min(1100, width));
    plot.height = Math.max(240, Math.min(750, height));
    this.apply(next);
  }
  stack() {
    const next = { ...this.state, layout: {} };
    markAutomatic(next, Object.keys(this.state.layout), false);
    this.apply(next);
  }
  redo() {
    if (!this.canRedo) return;
    this.documentOwner.redo();
    this.past.push(this.future.pop() ?? {});
    this.clearCursors();
    this.emit();
  }
  undo() {
    if (this.documentOwner.reader.preview()) {
      this.cancelPreview();
      return;
    }
    const previous = this.past.pop();
    this.clearCursors();
    try {
      if (this.documentOwner.canUndo) {
        this.documentOwner.undo();
        this.future.push(previous ?? {});
        previous?.undo?.();
      }
    } finally {
      this.emit();
    }
  }
}
