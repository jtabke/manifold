import initWasm, { WasmEngine } from "./wasm/manifold_wasm.js";
import type {
  AdversarialStressResult, BackSolveResult, BoundVerifyResult, CalibrateResult, CalibrateTarget, CommandBatch,
  CompareMatrix, ConstraintAuditResult, DispatchResponse, Document, EvaluatedSnapshot, FeasibleMap2DResult, FeasibleMap3DResult,
  GoalSeekResult, ImpactGraph, ParetoCandidate, ParetoResult, PluginEvalResponse, Proposal,
  RoutedLink, SensitivityEntry, SweepResult, TornadoResult,
} from "./generated/index.ts";

export interface FeasibleMap2DOptions {
  xCardId?: string; xSymbol?: string; xMin?: number; xMax?: number; xUnit?: string;
  yCardId?: string; ySymbol?: string; yMin?: number; yMax?: number; yUnit?: string;
  resolution?: number; caseIds?: string[]; mutedGates?: Record<string, string[]>;
}
export interface FeasibleMap3DOptions extends FeasibleMap2DOptions {
  zCardId?: string; zSymbol?: string; zMin?: number; zMax?: number; zUnit?: string;
}
export interface GoalSeekResponse extends GoalSeekResult { solutionUnit?: string; solutionInUnit?: number; solutionDisplay?: string; }
export interface ConvertedQuantity { value: number; siValue: number; unit: string; formatted: string; autoFormatted: string; absolute: boolean; }
export interface UnitConversionOption { unit: string; value: number; formatted: string; }
export interface RegisteredPluginInfo { id: string; name: string; inputs: Array<{ name: string; unit: string }>; outputs: Array<{ name: string; unit: string }>; }
export interface BackSolveOptions {
  gateCardId?: string; gateLineIndex?: number; targetMarginPct?: number; maxDeltaPct?: number; caseIds?: string[];
}
export interface CalibrateOptions {
  targets: CalibrateTarget[]; knobs?: string[]; maxDeltaPct?: number; caseIds?: string[];
}
export interface CaseOverlayPreview {
  summary?: string; overrides?: Record<string, string>; tabSelections?: Record<string, string>;
  mutedCards?: string[]; mutedGates?: Record<string, string[]>; activeCounts?: Record<string, number>;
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
  evaluateSequenceStep(caseId: string, stepIndex: number): EvaluatedSnapshot { return this.timedEval(() => this.wasm.evaluateSequenceStepJson(caseId, stepIndex)); }
  compareCases(caseIds?: string[], overrides?: TransientOverride[]): CompareMatrix {
    return JSON.parse(this.wasm.compareCasesJson(optJson(caseIds), optJson(overrides))) as CompareMatrix;
  }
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
  sweep(cardId: string, sym: string, min: number, max: number, steps: number, unit?: string, logScale?: boolean): SweepResult {
    return JSON.parse(this.wasm.sweepJson(cardId, sym, min, max, steps, unit, logScale)) as SweepResult;
  }
  sensitivity(cardId: string, symbol: string): SensitivityEntry[] {
    return JSON.parse(this.wasm.sensitivityJson(cardId, symbol)) as SensitivityEntry[];
  }
  solveFor(gateCardId: string, gateLineIdx: number, inputCardId: string, inputSym: string, min: number, max: number, unit?: string): GoalSeekResponse {
    return JSON.parse(this.wasm.solveForJson(gateCardId, gateLineIdx, inputCardId, inputSym, min, max, unit)) as GoalSeekResponse;
  }
  convertQuantity(value: number, fromUnit: string, toUnit: string, absolute = false): ConvertedQuantity {
    return JSON.parse(this.wasm.convertQuantityJson(value, fromUnit, toUnit, absolute)) as ConvertedQuantity;
  }
  formatInUnit(siValue: number, unit: string, absolute = false): string { return this.wasm.formatInUnit(siValue, unit, absolute); }
  compatibleUnitsForValue(siValue: number, unit: string, absolute = false): UnitConversionOption[] {
    return JSON.parse(this.wasm.compatibleUnitsForValueJson(siValue, unit, absolute)) as UnitConversionOption[];
  }
  commonUnits(): string[] { return JSON.parse(this.wasm.commonUnitsJson()) as string[]; }
  paretoExplore(caseIds?: string[], objectiveSymbol?: string, maximize?: boolean): ParetoResult {
    return JSON.parse(this.wasm.paretoExploreJson(optJson(caseIds), objectiveSymbol, maximize)) as ParetoResult;
  }
  previewCaseOverlay(candidate: ParetoCandidate | CaseOverlayPreview): EvaluatedSnapshot {
    return JSON.parse(this.wasm.previewCaseOverlayJson(JSON.stringify(candidate))) as EvaluatedSnapshot;
  }
  feasibleMap2D(opts?: FeasibleMap2DOptions): FeasibleMap2DResult {
    return JSON.parse(this.wasm.feasibleMap2DJson(optJson(opts))) as FeasibleMap2DResult;
  }
  feasibleMap3D(opts?: FeasibleMap3DOptions): FeasibleMap3DResult {
    return JSON.parse(this.wasm.feasibleMap3DJson(optJson(opts))) as FeasibleMap3DResult;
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
  verifyBounds(opts?: { cardId?: string; gateLineIndex?: number; maxBoxes?: number; caseIds?: string[] }): BoundVerifyResult {
    return JSON.parse(this.wasm.verifyBoundsJson(optJson(opts))) as BoundVerifyResult;
  }
  emitBoundLeanCert(res: BoundVerifyResult): string {
    return this.wasm.emitBoundLeanCert(JSON.stringify(res));
  }
  varianceTornado(opts?: { gateCardId?: string; gateLineIndex?: number; caseIds?: string[] }): TornadoResult {
    return JSON.parse(this.wasm.varianceTornadoJson(optJson(opts))) as TornadoResult;
  }
  auditConstraints(opts?: { relaxPct?: number; caseIds?: string[] }): ConstraintAuditResult {
    return JSON.parse(this.wasm.auditConstraintsJson(optJson(opts))) as ConstraintAuditResult;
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
  saveCanonicalJson(): string { return this.wasm.saveCanonicalJson(); }
  exportMarkdown(caseId?: string): string { return this.wasm.exportMarkdown(caseId); }
  exportCsv(caseId?: string): string { return this.wasm.exportCsv(caseId); }
  loadArchive(bytes: Uint8Array): void { this.wasm = WasmEngine.fromArchive(bytes); }
}
