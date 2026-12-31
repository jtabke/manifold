import initWasm, { WasmEngine } from "./wasm/manifold_wasm.js";
import type {
  AdversarialStressResult, BackSolveResult, CalibrateResult, CalibrateTarget, CommandBatch,
  CompareMatrix, DispatchResponse, Document, EvaluatedSnapshot, FeasibleMap2DResult,
  GoalSeekResult, ImpactGraph, ParetoCandidate, ParetoResult, PluginEvalResponse, Proposal,
  RoutedLink, SensitivityEntry, SweepResult, TornadoResult,
} from "./generated/index.ts";

export interface FeasibleMap2DOptions {
  xCardId?: string; xSymbol?: string; xMin?: number; xMax?: number;
  yCardId?: string; ySymbol?: string; yMin?: number; yMax?: number;
  resolution?: number; caseIds?: string[];
}
export interface BackSolveOptions {
  gateCardId?: string; gateLineIndex?: number; targetMarginPct?: number; maxDeltaPct?: number; caseIds?: string[];
}
export interface CalibrateOptions {
  targets: CalibrateTarget[]; knobs?: string[]; maxDeltaPct?: number; caseIds?: string[];
}
export interface CaseOverlayPreview {
  summary?: string; overrides?: Record<string, string>; tabSelections?: Record<string, string>;
  mutedCards?: string[]; activeCounts?: Record<string, number>;
}
export interface TransientOverride { cardId: string; symbol: string; value: number; unit: string; }
export interface PortCandidate { cardId: string; symbol: string; unit: string; }
export interface PortCompatibility { sourceUnit: string; compatible: PortCandidate[]; incompatible: PortCandidate[]; }

const optJson = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

/**
 * Thin typed client wrapping the in-browser Rust WASM engine.
 * TypeScript owns zero math, zero solver logic, and zero graph invariants.
 */
export class EngineClient {
  private wasm: WasmEngine;
  public lastEvalMs = 0;

  private constructor(wasm: WasmEngine) { this.wasm = wasm; }

  static async create(docId = "manifold-v2"): Promise<EngineClient> {
    await initWasm();
    return new EngineClient(new WasmEngine(docId));
  }

  private timedEval(run: () => string): EvaluatedSnapshot {
    const t0 = performance.now();
    const snap = JSON.parse(run()) as EvaluatedSnapshot;
    this.lastEvalMs = performance.now() - t0;
    return snap;
  }

  revision(): number { return this.wasm.revision(); }
  document(): Document { return JSON.parse(this.wasm.documentJson()) as Document; }
  evaluateActive(caseIds?: string[]): EvaluatedSnapshot { return this.timedEval(() => this.wasm.evaluateActiveJson(optJson(caseIds))); }
  compareCases(caseIds?: string[]): CompareMatrix { return JSON.parse(this.wasm.compareCasesJson(optJson(caseIds))) as CompareMatrix; }
  previewEvaluate(overrides: TransientOverride[], caseIds?: string[]): EvaluatedSnapshot {
    return this.timedEval(() => this.wasm.previewEvaluateJson(JSON.stringify(overrides), optJson(caseIds)));
  }
  putPluginResult(inputHash: string, response: PluginEvalResponse): void { this.wasm.putPluginResultJson(inputHash, JSON.stringify(response)); }
  dispatch(batch: CommandBatch): DispatchResponse { return JSON.parse(this.wasm.dispatchBatchJson(JSON.stringify(batch))) as DispatchResponse; }
  prepareEdit(batch: CommandBatch): Proposal { return JSON.parse(this.wasm.prepareEditJson(JSON.stringify(batch))) as Proposal; }
  previewBatch(batch: CommandBatch): EvaluatedSnapshot { return JSON.parse(this.wasm.previewBatchJson(JSON.stringify(batch))) as EvaluatedSnapshot; }
  impactGraph(cardId: string): ImpactGraph { return JSON.parse(this.wasm.impactGraphJson(cardId)) as ImpactGraph; }
  compatiblePorts(fromCardId: string, fromSymbol: string): PortCompatibility {
    return JSON.parse(this.wasm.compatiblePortsJson(fromCardId, fromSymbol)) as PortCompatibility;
  }
  hitTest(x: number, y: number): string[] { return JSON.parse(this.wasm.hitTestJson(x, y)) as string[]; }
  queryRect(x: number, y: number, width: number, height: number): string[] {
    return JSON.parse(this.wasm.queryRectJson(x, y, width, height)) as string[];
  }
  routeLinks(): RoutedLink[] { return JSON.parse(this.wasm.routeLinksJson()) as RoutedLink[]; }
  sweep(cardId: string, symbol: string, min: number, max: number, steps: number): SweepResult {
    return JSON.parse(this.wasm.sweepJson(cardId, symbol, min, max, steps)) as SweepResult;
  }
  sensitivity(cardId: string, symbol: string): SensitivityEntry[] {
    return JSON.parse(this.wasm.sensitivityJson(cardId, symbol)) as SensitivityEntry[];
  }
  solveFor(gateCardId: string, gateLineIdx: number, inputCardId: string, inputSymbol: string, min: number, max: number): GoalSeekResult {
    return JSON.parse(this.wasm.solveForJson(gateCardId, gateLineIdx, inputCardId, inputSymbol, min, max)) as GoalSeekResult;
  }
  paretoExplore(caseIds?: string[], objectiveSymbol?: string): ParetoResult {
    return JSON.parse(this.wasm.paretoExploreJson(optJson(caseIds), objectiveSymbol)) as ParetoResult;
  }
  previewCaseOverlay(candidate: ParetoCandidate | CaseOverlayPreview): EvaluatedSnapshot {
    return JSON.parse(this.wasm.previewCaseOverlayJson(JSON.stringify(candidate))) as EvaluatedSnapshot;
  }
  feasibleMap2D(opts?: FeasibleMap2DOptions): FeasibleMap2DResult {
    return JSON.parse(this.wasm.feasibleMap2DJson(optJson(opts))) as FeasibleMap2DResult;
  }
  backSolve(opts?: BackSolveOptions): BackSolveResult {
    return JSON.parse(this.wasm.backSolveJson(optJson(opts))) as BackSolveResult;
  }
  calibrate(opts: CalibrateOptions): CalibrateResult {
    return JSON.parse(this.wasm.calibrateJson(JSON.stringify(opts))) as CalibrateResult;
  }
  adversarialStress(caseIds?: string[]): AdversarialStressResult {
    return JSON.parse(this.wasm.adversarialStressJson(optJson(caseIds))) as AdversarialStressResult;
  }
  varianceTornado(opts?: { gateCardId?: string; gateLineIndex?: number; caseIds?: string[] }): TornadoResult {
    return JSON.parse(this.wasm.varianceTornadoJson(optJson(opts))) as TornadoResult;
  }
  autoOrganizeBatch(cardIds?: string[]): CommandBatch {
    return JSON.parse(this.wasm.autoOrganizeBatchJson(cardIds && cardIds.length > 0 ? JSON.stringify(cardIds) : undefined)) as CommandBatch;
  }

  undo(): boolean { return this.wasm.undo(); }
  redo(): boolean { return this.wasm.redo(); }
  canUndo(): boolean { return this.wasm.canUndo(); }
  canRedo(): boolean { return this.wasm.canRedo(); }
  putAsset(bytes: Uint8Array, mime: string, filename?: string): string { return this.wasm.putAsset(bytes, mime, filename); }
  getAsset(hash: string): Uint8Array | undefined { return this.wasm.getAsset(hash); }
  saveArchive(): Uint8Array { return this.wasm.saveArchive(); }
  loadArchive(bytes: Uint8Array): void { this.wasm = WasmEngine.fromArchive(bytes); }
}
