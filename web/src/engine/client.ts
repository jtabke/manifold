import initWasm, { WasmEngine } from "./wasm/manifold_wasm.js";
import type {
  AdversarialStressResult,
  BackSolveResult,
  CalibrateResult,
  CalibrateTarget,
  CommandBatch,
  CompareMatrix,
  DispatchResponse,
  Document,
  EvaluatedSnapshot,
  FeasibleMap2DResult,
  GoalSeekResult,
  ImpactGraph,
  ParetoCandidate,
  ParetoResult,
  PluginEvalResponse,
  Proposal,
  RoutedLink,
  SensitivityEntry,
  SweepResult,
} from "./generated/index.ts";

export interface FeasibleMap2DOptions {
  xCardId?: string;
  xSymbol?: string;
  xMin?: number;
  xMax?: number;
  yCardId?: string;
  ySymbol?: string;
  yMin?: number;
  yMax?: number;
  resolution?: number;
  caseIds?: string[];
}

export interface BackSolveOptions {
  gateCardId?: string;
  gateLineIndex?: number;
  targetMarginPct?: number;
  maxDeltaPct?: number;
  caseIds?: string[];
}

export interface CalibrateOptions {
  targets: CalibrateTarget[];
  knobs?: string[];
  maxDeltaPct?: number;
  caseIds?: string[];
}

export interface CaseOverlayPreview {
  summary?: string;
  overrides?: Record<string, string>;
  tabSelections?: Record<string, string>;
  mutedCards?: string[];
  activeCounts?: Record<string, number>;
}

export interface TransientOverride {
  cardId: string;
  symbol: string;
  value: number;
  unit: string;
}

export interface PortCandidate {
  cardId: string;
  symbol: string;
  unit: string;
}

export interface PortCompatibility {
  sourceUnit: string;
  compatible: PortCandidate[];
  incompatible: PortCandidate[];
}

/**
 * Thin typed client wrapping the in-browser Rust WASM engine.
 * TypeScript owns zero math, zero solver logic, and zero graph invariants.
 */
export class EngineClient {
  private wasm: WasmEngine;
  public lastEvalMs = 0;

  private constructor(wasm: WasmEngine) {
    this.wasm = wasm;
  }

  static async create(docId = "manifold-v2"): Promise<EngineClient> {
    await initWasm();
    return new EngineClient(new WasmEngine(docId));
  }

  revision(): number {
    return this.wasm.revision();
  }

  document(): Document {
    return JSON.parse(this.wasm.documentJson()) as Document;
  }

  evaluateActive(caseIds?: string[]): EvaluatedSnapshot {
    const t0 = performance.now();
    const arg = caseIds ? JSON.stringify(caseIds) : undefined;
    const snap = JSON.parse(this.wasm.evaluateActiveJson(arg)) as EvaluatedSnapshot;
    this.lastEvalMs = performance.now() - t0;
    return snap;
  }

  compareCases(caseIds?: string[]): CompareMatrix {
    const arg = caseIds ? JSON.stringify(caseIds) : undefined;
    return JSON.parse(this.wasm.compareCasesJson(arg)) as CompareMatrix;
  }

  previewEvaluate(overrides: TransientOverride[], caseIds?: string[]): EvaluatedSnapshot {
    const t0 = performance.now();
    const arg = caseIds ? JSON.stringify(caseIds) : undefined;
    const snap = JSON.parse(
      this.wasm.previewEvaluateJson(JSON.stringify(overrides), arg),
    ) as EvaluatedSnapshot;
    this.lastEvalMs = performance.now() - t0;
    return snap;
  }

  putPluginResult(inputHash: string, response: PluginEvalResponse): void {
    this.wasm.putPluginResultJson(inputHash, JSON.stringify(response));
  }

  dispatch(batch: CommandBatch): DispatchResponse {
    return JSON.parse(this.wasm.dispatchBatchJson(JSON.stringify(batch))) as DispatchResponse;
  }

  prepareEdit(batch: CommandBatch): Proposal {
    return JSON.parse(this.wasm.prepareEditJson(JSON.stringify(batch))) as Proposal;
  }

  previewBatch(batch: CommandBatch): EvaluatedSnapshot {
    return JSON.parse(this.wasm.previewBatchJson(JSON.stringify(batch))) as EvaluatedSnapshot;
  }

  impactGraph(cardId: string): ImpactGraph {
    return JSON.parse(this.wasm.impactGraphJson(cardId)) as ImpactGraph;
  }

  compatiblePorts(fromCardId: string, fromSymbol: string): PortCompatibility {
    return JSON.parse(
      this.wasm.compatiblePortsJson(fromCardId, fromSymbol),
    ) as PortCompatibility;
  }

  hitTest(x: number, y: number): string[] {
    return JSON.parse(this.wasm.hitTestJson(x, y)) as string[];
  }

  queryRect(x: number, y: number, width: number, height: number): string[] {
    return JSON.parse(this.wasm.queryRectJson(x, y, width, height)) as string[];
  }

  routeLinks(): RoutedLink[] {
    return JSON.parse(this.wasm.routeLinksJson()) as RoutedLink[];
  }

  sweep(cardId: string, symbol: string, min: number, max: number, steps: number): SweepResult {
    return JSON.parse(this.wasm.sweepJson(cardId, symbol, min, max, steps)) as SweepResult;
  }

  sensitivity(cardId: string, symbol: string): SensitivityEntry[] {
    return JSON.parse(this.wasm.sensitivityJson(cardId, symbol)) as SensitivityEntry[];
  }

  solveFor(
    gateCardId: string,
    gateLineIdx: number,
    inputCardId: string,
    inputSymbol: string,
    min: number,
    max: number,
  ): GoalSeekResult {
    return JSON.parse(
      this.wasm.solveForJson(gateCardId, gateLineIdx, inputCardId, inputSymbol, min, max),
    ) as GoalSeekResult;
  }

  paretoExplore(caseIds?: string[], objectiveSymbol?: string): ParetoResult {
    return JSON.parse(
      this.wasm.paretoExploreJson(
        caseIds ? JSON.stringify(caseIds) : undefined,
        objectiveSymbol,
      ),
    ) as ParetoResult;
  }

  previewCaseOverlay(candidate: ParetoCandidate | CaseOverlayPreview): EvaluatedSnapshot {
    return JSON.parse(this.wasm.previewCaseOverlayJson(JSON.stringify(candidate))) as EvaluatedSnapshot;
  }

  feasibleMap2D(opts?: FeasibleMap2DOptions): FeasibleMap2DResult {
    return JSON.parse(
      this.wasm.feasibleMap2DJson(opts ? JSON.stringify(opts) : undefined),
    ) as FeasibleMap2DResult;
  }

  backSolve(opts?: BackSolveOptions): BackSolveResult {
    return JSON.parse(
      this.wasm.backSolveJson(opts ? JSON.stringify(opts) : undefined),
    ) as BackSolveResult;
  }

  calibrate(opts: CalibrateOptions): CalibrateResult {
    return JSON.parse(this.wasm.calibrateJson(JSON.stringify(opts))) as CalibrateResult;
  }

  adversarialStress(caseIds?: string[]): AdversarialStressResult {
    return JSON.parse(
      this.wasm.adversarialStressJson(caseIds ? JSON.stringify(caseIds) : undefined),
    ) as AdversarialStressResult;
  }

  autoOrganizeBatch(cardIds?: string[]): CommandBatch {
    return JSON.parse(
      this.wasm.autoOrganizeBatchJson(cardIds && cardIds.length > 0 ? JSON.stringify(cardIds) : undefined),
    ) as CommandBatch;
  }

  undo(): boolean {
    return this.wasm.undo();
  }

  redo(): boolean {
    return this.wasm.redo();
  }

  canUndo(): boolean {
    return this.wasm.canUndo();
  }

  canRedo(): boolean {
    return this.wasm.canRedo();
  }

  putAsset(bytes: Uint8Array, mime: string, filename?: string): string {
    return this.wasm.putAsset(bytes, mime, filename);
  }

  getAsset(hash: string): Uint8Array | undefined {
    return this.wasm.getAsset(hash);
  }

  saveArchive(): Uint8Array {
    return this.wasm.saveArchive();
  }

  loadArchive(bytes: Uint8Array): void {
    this.wasm = WasmEngine.fromArchive(bytes);
  }
}
