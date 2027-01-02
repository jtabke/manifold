import { EngineClient, type RegisteredPluginInfo } from "./engine/client.ts";
import type {
  BackSolveResult, Card, CardEval, Case, Command, CommandBatch,
  DispatchResponse, Document, EvaluatedSnapshot, FeasibleMap2DResult, FeasibleMap3DResult, ImpactGraph, ParetoResult, PlaneState, Proposal, Rect, SweepResult, TornadoResult,
} from "./engine/generated/index.ts";
import {
  ASSIGN_SYM_RE, parseAssignSym, parseQtyText, parseScrubLiteral, patchAssignmentLine, splitInlineComment,
} from "./viewport/mathFormat.ts";
import {
  computeCardHeight,
  type AlignGuides, type Camera, type CardPlotData, type DraftLinkState,
  type GrabAxisState, type HitRegion, type PieMenuState, type ProbeHudState,
  type ShadingLens, type ThemeId,
} from "./viewport/renderer.ts";
import { applyTheme, loadSavedThemeId } from "./viewport/theme.ts";
import { drawMap2DCanvas, type MapWallPill } from "./viewport/viewCards.ts";

export { ASSIGN_SYM_RE, parseAssignSym };
export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const ERR_LINK_STATUS = new Set(["error", "cycle", "unit-mismatch", "missing-source"]);
const AFFINE_TEMP_RE = /^(?:°|deg)[CF]$/;

export interface CachedViewMap { key: string; res: FeasibleMap2DResult; offscreen: HTMLCanvasElement; pills?: MapWallPill[]; }
export interface CachedViewMap3D { key: string; res: FeasibleMap3DResult; }
export interface CachedViewPareto { key: string; res: ParetoResult; }
export interface CachedViewTornado { key: string; res: TornadoResult; }
export const DEFAULT_PLANES: [PlaneState, PlaneState, PlaneState] = [{ visible: true, opacity: 1 }, { visible: true, opacity: 1 }, { visible: true, opacity: 1 }];
export const LENSES: ShadingLens[] = ["schematic", "margin", "provenance"];
export type ToolMode = "select" | "card" | "link" | "ink" | "pan";
export type InkTool = "pen" | "line" | "rect" | "circle" | "text" | "eraser";
export interface DraftInkState {
  tool: Exclude<InkTool, "eraser" | "text">;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}
export interface KnobEnvelope { min: number; max: number; passMask: boolean[]; curFrac: number; }
export interface BackSolvePreview { key: string; result: BackSolveResult; overrides: Record<string, string>; }
export interface BlueprintTemplate {
  id: string; name: string;
  cards: Array<{ alias: string; name: string; dx: number; dy: number; width: number; height: number; tags: string[]; lines: string[] }>;
  links: Array<{ fromAlias: string; fromSymbol: string; toAlias: string; toSymbol: string }>;
}

const BLUEPRINT_STORAGE_KEY = "manifold.blueprints.v1";
const AUTOSAVE_STORAGE_KEY = "manifold.autosave.v2";
const AUTOSAVE_MAX_CHARS = 2_000_000;
const bpCard = (alias: string, name: string, dx: number, tag: string, lines: string[]) =>
  ({ alias, name, dx, dy: 0, width: 250, height: 118, tags: [tag], lines });

const BUILTIN_BLUEPRINTS: BlueprintTemplate[] = [
  { id: "builtin-2-stage-balance", name: "2-Stage Balance", cards: [bpCard("source", "Source", 0, "stage-1", ["supply = 100", "efficiency = 0.85", "output = supply * efficiency"]), bpCard("sink", "Balance", 310, "stage-2", ["demand = 70", "net = output - demand", "net >= 0"])], links: [{ fromAlias: "source", fromSymbol: "output", toAlias: "sink", toSymbol: "output" }] },
  { id: "builtin-gain-gate", name: "Gain + Gate", cards: [bpCard("input", "Input Stage", 0, "stage-1", ["x = 10", "gain = 2.5", "y = x * gain"]), bpCard("gate", "Check Gate", 310, "stage-2", ["limit = 30", "margin = limit - y", "y <= limit"])], links: [{ fromAlias: "input", fromSymbol: "y", toAlias: "gate", toSymbol: "y" }] },
];

function readUserBlueprints(): BlueprintTemplate[] {
  try { const p = JSON.parse(localStorage.getItem(BLUEPRINT_STORAGE_KEY) || "null"); if (Array.isArray(p)) return p as BlueprintTemplate[]; } catch { /* ignore */ }
  return [];
}
export const listBlueprints = (): BlueprintTemplate[] => [...BUILTIN_BLUEPRINTS, ...readUserBlueprints()];

export function hiddenByCollapsedParent(doc: Document, collapsedParents: Set<string>): Set<string> {
  const hidden = new Set<string>();
  if (collapsedParents.size === 0) return hidden;
  for (const card of Object.values(doc.cards)) {
    const seen = new Set<string>([card.id]);
    for (let pid = card.parentId; pid && !seen.has(pid); pid = doc.cards[pid]?.parentId) {
      if (collapsedParents.has(pid)) { hidden.add(card.id); break; }
      seen.add(pid);
    }
  }
  return hidden;
}

export interface DaemonBridge {
  onDispatch: (batch: CommandBatch) => void;
  onUndo: () => void;
  onRedo: () => void;
  runPluginCard: (cardId: string) => Promise<void>;
}

export interface AppState {
  engine: EngineClient; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; btnZoom: HTMLButtonElement;
  camera: Camera; cameraAnim: { from: Camera; to: Camera; startMs: number; durationMs: number } | null;
  selectionChangedAt: number; doc: Document; snap: EvaluatedSnapshot; baselineSnap: EvaluatedSnapshot | null;
  deltaFadeUntil: number; backSolvePreview: BackSolvePreview | null; dragGhosts: Rect[] | null; hitRegions: HitRegion[];
  selectedCardIds: Set<string>; selectedLinkId: string | null; hoveredCardId: string | null;
  hoveredSubsystemTag: string | null; hoveredBundleKey: string | null; selectedBundleLinkIds: string[] | null;
  gateFlipRipples: Map<string, { startMs: number; pass: boolean }>; shadowPrices: Map<string, number> | null;
  failingLevers: Map<string, "up" | "down">; knobEnvelopes: Map<string, KnobEnvelope>; previewMutedCards: Set<string> | null; impact: ImpactGraph | null; activeTag: string | null;
  globalPlanes: [boolean, boolean, boolean]; theme: ThemeId; activeTool: ToolMode; showMinimap: boolean;
  visualMode: boolean; expandedMathCards: Set<string>; conceptBoardMode: boolean; conceptSnapshots: Map<string, EvaluatedSnapshot>;
  hoveredCaseId: string | null; brushedOutCaseIds: Set<string>; diffCasePair: [string, string] | null;
  editingSketchCardId: string | null; xrayModifierGroupId: string | null;
  outlinerTab: "tree" | "cases"; proposalIndex: number; cachedCaseStatusRev: number;
  cachedCaseStatus: Map<string, { passing: number; total: number }>; lensIdx: number; inkMode: boolean;
  inkTool: InkTool; inkColor: string; inkWidth: number; draftInk: DraftInkState | null;
  blinkActive: boolean; hoverPreviewCase: string | null; plotEnabledCards: Set<string>;
  cardPlots: Map<string, CardPlotData>; plotCursorX: Map<string, number>; imageCache: Map<string, HTMLImageElement>;
  viewMapCache: Map<string, CachedViewMap>; viewMap3DCache: Map<string, CachedViewMap3D>;
  viewParetoCache: Map<string, CachedViewPareto>; viewTornadoCache: Map<string, CachedViewTornado>;
  map2dCursors: Map<string, { x: number; y: number }>; map3dAngles: Map<string, { yaw: number; pitch: number }>;
  benchResiduals: Map<string, Array<{ symbol: string; errorPct: number }>>; proposalQueue: Map<string, Proposal>;
  proposalPreviewActive: boolean; registeredPlugins: RegisteredPluginInfo[]; activeSeqStepIndex: number | null;
  activeSeqStepCaseId: string | null; hoveredError: { text: string; screenX: number; screenY: number } | null;
  xrayTarget: { cardId: string; symbol: string; screenX: number; screenY: number } | null;
  isDirty: boolean; daemonConnected: boolean; collapsedParents: Set<string>;
  activeBlueprint: BlueprintTemplate | null; blueprintCursor: { x: number; y: number } | null;
  cropCardId: string | null; cropDragRect: Rect | null; marquee: Rect | null; draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null; alignGuides: AlignGuides | null; pieMenu: PieMenuState | null;
  probe: ProbeHudState | null; scrubLabel: string | null; lastMouseScreen: { x: number; y: number };
  liftedGate?: { cardId: string; gateKey: string; raw: string } | null;
  liftedBaseSnap?: EvaluatedSnapshot | null;
  hoveredMapWall?: { cardId: string; gateIndex: number } | null; hoveredGateRow?: { cardId: string; lineIndex: number } | null;
  isDragging: boolean; daemonBridge: DaemonBridge | null;
  onCloseExplore: (() => void) | null; onResetWorkspace: (() => void) | null;
  refresh: (caseOverride?: string[]) => void; scheduleDraw: () => void;
  showToast: (msg: string, durationMs?: number) => void;
  previewBackSolve: (opts?: { gateCardId?: string; gateLineIndex?: number }) => boolean;
  applyBackSolvePreview: () => void; cancelBackSolvePreview: () => void;
  setTheme: (id: ThemeId, silent?: boolean) => void; organizeLayout: (cardIds?: string[]) => void;
  closeAllPopovers: () => void; togglePopover: (el: HTMLElement) => void;
  dispatch: (batch: CommandBatch) => DispatchResponse; commit: (commands: Command[], summary?: string) => DispatchResponse;
  undo: () => boolean; redo: () => boolean; selectCard: (id: string, fit?: boolean) => void;
  toggleCardPlot: (id: string) => void; getOverlayCase: () => Case | null;
  glideCameraTo: (to: Camera, durationMs?: number) => void; cancelCameraAnim: () => void;
  fitCameraToCards: (ids?: string[], instant?: boolean) => void;
  screenToWorld: (sx: number, sy: number) => { x: number; y: number };
  worldToScreen: (wx: number, wy: number) => { x: number; y: number };
  recomputeCardPlots: () => void; syncMediaImages: () => void; syncViewCards: () => void;
  toggleCollapseParent: (cardId: string) => void; groupSelectionIntoChip: (name?: string) => void;
  listBlueprints: () => BlueprintTemplate[]; saveSelectionAsBlueprint: (name: string) => BlueprintTemplate | null;
  stampBlueprintAt: (bp: BlueprintTemplate, worldX: number, worldY: number) => void;
}

export const activeCaseStack = (state: AppState): string[] | undefined =>
  state.activeSeqStepCaseId ? [state.activeSeqStepCaseId] : state.doc.activeCases.length ? state.doc.activeCases : undefined;

export function getOverlayCase(state: AppState): Case | null {
  const cid = state.snap.activeCases[0];
  if (!cid || cid === state.doc.cases[0]?.id) return null;
  const k = state.doc.cases.find((c) => c.id === cid);
  return k?.kind.kind === "overlay" ? k : null;
}

export function effectiveActiveCount(doc: Document, card: Card, activeIds: string[], seqStepIndex?: number | null): number {
  let ac = card.activeCount ?? card.count;
  for (const cid of activeIds) {
    const k = doc.cases.find((c) => c.id === cid);
    if (k?.activeCounts[card.id] !== undefined) ac = k.activeCounts[card.id];
    if (k?.kind.kind === "sequence" && k.kind.steps.length > 0) {
      const idx = seqStepIndex != null ? Math.max(0, Math.min(k.kind.steps.length - 1, seqStepIndex)) : k.kind.steps.length - 1;
      const stepId = k.kind.steps[idx].caseId;
      const stepOv = doc.cases.find((c) => c.id === stepId)?.activeCounts[card.id];
      if (stepOv !== undefined) ac = stepOv;
    }
  }
  return ac;
}

export function convertValueToUnit(state: AppState, val: number, fromUnit: string, toUnit: string, cardId: string, sym: string, sig = 5): number {
  const f = fromUnit.trim() || "1", t = toUnit.trim() || "1";
  if (f === t) return val;
  const ev = state.snap.cards[cardId]?.symbols[sym]?.value;
  const abs = Boolean(ev && "absolute" in ev && ev.absolute) || AFFINE_TEMP_RE.test(f) || AFFINE_TEMP_RE.test(t);
  try {
    const conv = state.engine.convertQuantity(val, f, t, abs);
    if (Number.isFinite(conv.value)) return Number(conv.value.toPrecision(sig));
  } catch { /* fall back to original unit */ }
  return val;
}

export function topHitRegion(hitRegions: HitRegion[], wx: number, wy: number, pred?: (r: HitRegion) => boolean): HitRegion | undefined {
  for (let i = hitRegions.length - 1; i >= 0; i--) {
    const r = hitRegions[i];
    if (pointInRect(wx, wy, r.rect) && (!pred || pred(r))) return r;
  }
  return undefined;
}

export function downloadBlob(content: BlobPart, mime: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(state: AppState, text: string, label: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); state.showToast(`Copied ${label} to clipboard`); }
  catch { state.showToast(`${label} ready (clipboard unavailable)`); }
}

async function streamBytes(input: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(input.slice()).then(() => writer.close());
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

export async function encodeShareDoc(json: string): Promise<string> {
  const gz = await streamBytes(new TextEncoder().encode(json), new CompressionStream("gzip"));
  let bin = "";
  for (let i = 0; i < gz.length; i++) bin += String.fromCharCode(gz[i]);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function decodeShareDoc(encoded: string): Promise<Uint8Array> {
  const b64 = encoded.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (encoded.length % 4)) % 4);
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return streamBytes(bytes, new DecompressionStream("gzip"));
}

export interface CaseDeltaPatch {
  overrides?: Record<string, string | null>; tabSelections?: Record<string, string | null>;
  activeCounts?: Record<string, number | null>; mutedCards?: string[] | Record<string, boolean>; summary?: string;
}

export function upsertCaseDelta(state: AppState, patch: CaseDeltaPatch, summary?: string): boolean {
  const k = getOverlayCase(state);
  if (!k) return false;
  const merge = <T,>(base: Record<string, T>, d?: Record<string, T | null>) => {
    const o = { ...base };
    if (d) for (const [key, v] of Object.entries(d)) { if (v === null) delete o[key]; else o[key] = v; }
    return o;
  };
  let mutedCards = k.mutedCards;
  if (patch.mutedCards) {
    if (Array.isArray(patch.mutedCards)) mutedCards = [...patch.mutedCards];
    else {
      const s = new Set(k.mutedCards);
      for (const [cid, m] of Object.entries(patch.mutedCards)) { if (m) s.add(cid); else s.delete(cid); }
      mutedCards = Array.from(s);
    }
  }
  state.commit([{ op: "upsertCase", case: { ...k, overrides: merge(k.overrides, patch.overrides), tabSelections: merge(k.tabSelections, patch.tabSelections), activeCounts: merge(k.activeCounts, patch.activeCounts), mutedCards } }], summary ?? patch.summary ?? `Update ${k.name}`);
  return true;
}

let autosaveTimer: number | null = null;
function writeAutosave(state: AppState): void {
  if (state.daemonConnected || !state.isDirty) return;
  try { const j = state.engine.saveCanonicalJson(); if (j.length <= AUTOSAVE_MAX_CHARS) localStorage.setItem(AUTOSAVE_STORAGE_KEY, j); } catch { /* ignore */ }
}
export function scheduleAutosave(state: AppState): void {
  if (state.daemonConnected || !state.isDirty) return;
  if (autosaveTimer !== null) window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => { autosaveTimer = null; writeAutosave(state); }, 450);
}
export function clearAutosave(): void {
  if (autosaveTimer !== null) { window.clearTimeout(autosaveTimer); autosaveTimer = null; }
  try { localStorage.removeItem(AUTOSAVE_STORAGE_KEY); } catch { /* ignore */ }
}
export function restoreAutosaveIfPresent(state: AppState): boolean {
  if (state.daemonConnected) return false;
  try {
    const saved = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!saved || saved.length > AUTOSAVE_MAX_CHARS) return false;
    state.engine.loadArchive(new TextEncoder().encode(saved));
    state.doc = state.engine.document(); state.snap = state.engine.evaluateActive();
    state.cachedCaseStatusRev = -1; state.isDirty = false;
    return true;
  } catch { return false; }
}

export function activeTabOf(card: Card | undefined, ce?: CardEval) {
  if (!card?.model) return undefined;
  return card.model.tabs.find((t) => t.id === (ce?.activeTab ?? card.model!.activeTab)) ?? card.model.tabs[0];
}

export function cardsByTag(doc: Document, tag: string): Card[] {
  return Object.values(doc.cards).filter((c) => c.tags[0] === tag);
}

export function addCardLine(state: AppState, cardId: string, tabId: string, line: string): void {
  const trimmed = line.trim();
  const card = state.doc.cards[cardId];
  const tab = card?.model?.tabs.find((t) => t.id === tabId);
  if (trimmed && card && tab) {
    state.commit([{ op: "patchTabLines", cardId, tabId, lines: [...tab.lines, trimmed] }], `Add equation on ${card.name}`);
  }
}

export function addCardTab(state: AppState, cardId: string, name?: string): void {
  const card = state.doc.cards[cardId];
  if (!card?.model) return;
  const n = card.model.tabs.length + 1;
  state.commit([{
    op: "upsertTab", cardId: card.id, activate: true,
    tab: { id: `opt-${n}`, name: name ?? `Option ${n}`, fidelity: { kind: "equations" }, lines: card.model.tabs[0]?.lines ?? ["x = 1"] },
  }], `Add tab on ${card.name}`);
}

export function muteCards(state: AppState, ids: string[], summary?: string): boolean {
  if (!ids.length) return false;
  const k = getOverlayCase(state);
  const nextMuted = !ids.every((id) => Boolean(state.doc.cards[id]?.muted) || Boolean(k?.mutedCards.includes(id)));
  if (k) upsertCaseDelta(state, { mutedCards: Object.fromEntries(ids.map((id) => [id, nextMuted])) }, summary ?? `${nextMuted ? "Mute" : "Unmute"} in ${k.name}`);
  else state.commit(ids.map((cardId) => ({ op: "setMuted" as const, cardId, muted: nextMuted })), summary);
  return nextMuted;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const pointInRect = (x: number, y: number, r: Rect): boolean =>
  x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

export const escapeHtml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function makeCard(
  id: string, name: string,
  pos: { x: number; y: number; width?: number; height?: number },
  lines: string[] | null,
  opts?: { tags?: string[]; visual?: Card["visual"] },
): Card {
  return {
    id, name, revision: 0, planes: DEFAULT_PLANES, tags: opts?.tags ?? ["scratch"], muted: false, count: 1, markup: [], metadata: {},
    bounds: { x: Math.round(pos.x), y: Math.round(pos.y), width: pos.width ?? 270, height: pos.height ?? 120 },
    ...(lines !== null ? { model: { tabs: [{ id: "default", name: "Default", fidelity: { kind: "equations" }, lines }], activeTab: "default", symbols: {}, iterative: false } } : {}),
    ...(opts?.visual ? { visual: opts.visual } : {}),
  };
}

export function uniqueCaseId(doc: Document, prefix: string): string {
  const existing = new Set(doc.cases.map((c) => c.id));
  let n = doc.cases.length + 1;
  while (existing.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

export const makeCase = (id: string, name: string, overrides: Record<string, string> = {}): Case => ({
  id, name, status: "draft", kind: { kind: "overlay" }, overrides, tabSelections: {}, mutedCards: [], activeCounts: {}, addedCards: [], addedLinks: [],
});

export const selectedCardsOf = (state: AppState): Card[] =>
  Array.from(state.selectedCardIds).map((id) => state.doc.cards[id]).filter(Boolean);

export function createAppState(
  engine: EngineClient, canvas: HTMLCanvasElement, popovers: HTMLElement[],
  toastEl: HTMLElement, btnZoom: HTMLButtonElement,
  onRefresh: (caseOverride?: string[]) => void, onScheduleDraw: () => void,
): AppState {
  let toastTimer: number | null = null;
  const cardsBounds = (cards: Card[]) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of cards) {
      minX = Math.min(minX, c.bounds.x); minY = Math.min(minY, c.bounds.y);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      maxY = Math.max(maxY, c.bounds.y + computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id)));
    }
    return { minX, minY, maxX, maxY };
  };

  const state: AppState = {
    engine, canvas, ctx: canvas.getContext("2d")!, btnZoom,
    camera: { x: 40, y: 30, zoom: 1 }, cameraAnim: null, selectionChangedAt: 0,
    doc: engine.document(), snap: engine.evaluateActive(),
    baselineSnap: null, deltaFadeUntil: 0, backSolvePreview: null, dragGhosts: null, hitRegions: [],
    selectedCardIds: new Set(), selectedLinkId: null, selectedBundleLinkIds: null,
    hoveredCardId: null, hoveredSubsystemTag: null, hoveredBundleKey: null,
    gateFlipRipples: new Map(), shadowPrices: null, failingLevers: new Map(), knobEnvelopes: new Map(), previewMutedCards: null, impact: null, activeTag: null,
    globalPlanes: [true, true, true], theme: loadSavedThemeId(), activeTool: "select",
    showMinimap: false, visualMode: true, expandedMathCards: new Set(), conceptBoardMode: false, conceptSnapshots: new Map(), hoveredCaseId: null, brushedOutCaseIds: new Set(), diffCasePair: null, editingSketchCardId: null, xrayModifierGroupId: null, outlinerTab: "tree", proposalIndex: 0,
    cachedCaseStatusRev: -1, cachedCaseStatus: new Map(),
    lensIdx: 0, inkMode: false, inkTool: "pen", inkColor: "#ef4444", inkWidth: 2.4, draftInk: null, blinkActive: false, hoverPreviewCase: null,
    plotEnabledCards: new Set(), cardPlots: new Map(), plotCursorX: new Map(),
    imageCache: new Map(), viewMapCache: new Map(), viewMap3DCache: new Map(), viewParetoCache: new Map(), viewTornadoCache: new Map(), map2dCursors: new Map(), map3dAngles: new Map(), benchResiduals: new Map(),
    proposalQueue: new Map(), proposalPreviewActive: false, registeredPlugins: [],
    activeSeqStepIndex: null, activeSeqStepCaseId: null, hoveredError: null, xrayTarget: null, isDirty: false, daemonConnected: false,
    collapsedParents: new Set(), activeBlueprint: null, blueprintCursor: null,
    cropCardId: null, cropDragRect: null, marquee: null, draftLink: null,
    grabAxis: null, alignGuides: null, pieMenu: null, probe: null, scrubLabel: null,
    lastMouseScreen: { x: 400, y: 300 }, isDragging: false, daemonBridge: null, onCloseExplore: null, onResetWorkspace: null,

    refresh(caseOverride) { onRefresh(caseOverride); if (state.isDirty && !state.daemonConnected) scheduleAutosave(state); },
    scheduleDraw() { onScheduleDraw(); },
    showToast(msg, durationMs = 2400) {
      toastEl.textContent = msg; toastEl.classList.remove("hidden");
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), durationMs);
    },
    previewBackSolve(opts) {
      state.onCloseExplore?.();
      const hasGate = opts?.gateCardId !== undefined && opts.gateLineIndex !== undefined, key = hasGate ? `${opts!.gateCardId}:${opts!.gateLineIndex}` : "all";
      if (state.backSolvePreview?.key === key) { state.applyBackSolvePreview(); return true; }
      const res = state.engine.backSolve({ ...(opts?.gateCardId !== undefined ? { gateCardId: opts.gateCardId, gateLineIndex: opts.gateLineIndex } : {}), targetMarginPct: 2, caseIds: activeCaseStack(state) });
      if (!res.adjustments.length) return false;
      state.baselineSnap = state.baselineSnap ?? state.snap; state.deltaFadeUntil = 0;
      state.backSolvePreview = { key, result: res, overrides: res.overrides };
      state.snap = state.engine.previewCaseOverlay({ overrides: res.overrides });
      const parts = res.adjustments.slice(0, 3).map((a) => `${a.symbol} ${a.beforeFormatted} → ${a.afterFormatted} (${a.deltaPct >= 0 ? "+" : ""}${a.deltaPct.toFixed(0)}%)`);
      const more = res.adjustments.length > 3 ? ` +${res.adjustments.length - 3} more` : "";
      state.showToast(`Back-Solve Preview: ${parts.join(", ")}${more} — ${key === "all" ? "press Enter to apply, Esc to cancel" : "click gate again or press Enter to apply, Esc to cancel"}`, 5500);
      state.scheduleDraw(); return true;
    },
    applyBackSolvePreview() {
      const prev = state.backSolvePreview; if (!prev) return;
      const prevBaseline = state.baselineSnap; state.backSolvePreview = null;
      const activeCase = state.getOverlayCase();
      if (activeCase) state.commit([{ op: "upsertCase", case: { ...activeCase, overrides: { ...activeCase.overrides, ...prev.overrides } } }], `Back-Solve (${activeCase.name})`);
      else {
        const byCard = new Map<string, Array<{ sym: string; rhs: string }>>();
        for (const [k, rhs] of Object.entries(prev.overrides)) { const dot = k.indexOf("."); if (dot > 0) (byCard.get(k.slice(0, dot)) ?? byCard.set(k.slice(0, dot), []).get(k.slice(0, dot))!).push({ sym: k.slice(dot + 1), rhs }); }
        const cmds: Command[] = [];
        for (const [cardId, items] of byCard) {
          const tab = activeTabOf(state.doc.cards[cardId], state.snap.cards[cardId]); if (!tab) continue;
          const nextLines = [...tab.lines]; let changed = false;
          for (const { sym, rhs } of items) {
            const idx = nextLines.findIndex((l) => parseScrubLiteral(l)?.sym === sym); if (idx < 0) continue;
            const lit = parseScrubLiteral(nextLines[idx])!, parsed = parseQtyText(rhs);
            const patched = parsed ? patchAssignmentLine(nextLines[idx], convertValueToUnit(state, parsed.num, parsed.unit || lit.unit || "1", lit.unit || parsed.unit || "1", cardId, sym, 6), lit.unit ? undefined : { unit: parsed.unit }) : `${lit.sym} ${lit.op} ${rhs}${lit.comment ? ` ${lit.comment}` : ""}`;
            if (patched) { nextLines[idx] = patched; changed = true; }
          }
          if (changed) cmds.push({ op: "patchTabLines", cardId, tabId: tab.id, lines: nextLines });
        }
        if (cmds.length) state.commit(cmds, "Apply Back-Solve"); else state.refresh();
      }
      if (prevBaseline) { state.baselineSnap = prevBaseline; state.deltaFadeUntil = performance.now() + 800; state.scheduleDraw(); }
      const n = prev.result.adjustments.length;
      state.showToast(`Applied Back-Solve (${n} knob${n === 1 ? "" : "s"}, ${prev.result.afterPassingGates}/${prev.result.totalGates} gates passing)`);
    },
    cancelBackSolvePreview() { if (!state.backSolvePreview) return; state.backSolvePreview = null; state.baselineSnap = null; state.deltaFadeUntil = 0; state.refresh(); state.showToast("Back-Solve preview cancelled"); },
    setTheme(id, silent = false) { const def = applyTheme(id); state.theme = def.id; state.syncViewCards(); if (!silent) state.showToast(`Theme: ${def.name}`); state.scheduleDraw(); },
    organizeLayout(cardIds) {
      const target = cardIds && cardIds.length >= 2 ? cardIds : state.selectedCardIds.size >= 2 ? Array.from(state.selectedCardIds) : undefined;
      const batch = state.engine.autoOrganizeBatch(target); if (!batch.commands.length) return;
      state.dispatch(batch); state.refresh(); if (!target) state.fitCameraToCards();
      state.showToast(target ? `Organized ${target.length} selected cards` : "Organized workspace by signal flow");
    },
    closeAllPopovers() { for (const p of popovers) p.classList.add("hidden"); },
    togglePopover(target) { const wasHidden = target.classList.contains("hidden"); state.closeAllPopovers(); if (wasHidden) target.classList.remove("hidden"); },
    dispatch(batch) { const res = state.engine.dispatch(batch); state.isDirty = true; state.daemonBridge?.onDispatch(batch); scheduleAutosave(state); return res; },
    commit(commands, summary) { const res = state.dispatch({ expectedRevision: state.engine.revision(), ...(summary ? { summary } : {}), commands }); state.refresh(); return res; },
    undo() { const changed = state.engine.undo(); if (changed) { state.isDirty = true; state.daemonBridge?.onUndo(); scheduleAutosave(state); } return changed; },
    redo() { const changed = state.engine.redo(); if (changed) { state.isDirty = true; state.daemonBridge?.onRedo(); scheduleAutosave(state); } return changed; },
    selectCard(id, fit = false) { state.selectedCardIds.clear(); state.selectedCardIds.add(id); state.selectedLinkId = null; state.selectionChangedAt = performance.now(); state.impact = state.engine.impactGraph(id); if (fit) state.fitCameraToCards([id]); else state.scheduleDraw(); },
    toggleCardPlot(id) { if (state.plotEnabledCards.has(id)) state.plotEnabledCards.delete(id); else state.plotEnabledCards.add(id); state.recomputeCardPlots(); state.scheduleDraw(); },
    getOverlayCase() { return getOverlayCase(state); },
    screenToWorld(sx, sy) { const r = canvas.getBoundingClientRect(); return { x: (sx - r.left - state.camera.x) / state.camera.zoom, y: (sy - r.top - state.camera.y) / state.camera.zoom }; },
    worldToScreen(wx, wy) { const r = canvas.getBoundingClientRect(); return { x: wx * state.camera.zoom + state.camera.x + r.left, y: wy * state.camera.zoom + state.camera.y + r.top }; },
    glideCameraTo(to, durationMs = 220) {
      if (durationMs <= 0 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        state.cameraAnim = null; state.camera = { ...to }; btnZoom.textContent = `${Math.round(to.zoom * 100)}%`; state.scheduleDraw(); return;
      }
      state.cameraAnim = { from: { ...state.camera }, to: { ...to }, startMs: performance.now(), durationMs };
      state.scheduleDraw();
    },
    cancelCameraAnim() { if (state.cameraAnim) { state.cameraAnim = null; btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`; } },
    fitCameraToCards(ids, instant = false) {
      const cards = ids?.length ? ids.map((id) => state.doc.cards[id]).filter(Boolean) : Object.values(state.doc.cards);
      let target: Camera = { x: 40, y: 30, zoom: 1 };
      if (state.conceptBoardMode && state.doc.cases.length > 1 && cards.length > 0 && !ids?.length) {
        const sharedRefs = cards.filter((c) => !c.model && c.visual?.type === "sketch" && !state.snap.cards[c.id]?.sketch), sysCards = cards.filter((c) => !sharedRefs.includes(c));
        const { minX, minY, maxX, maxY } = cardsBounds(sysCards.length ? sysCards : cards);
        const bw = Math.max(760, maxX - minX + 80), bh = Math.max(540, maxY - minY + 142), gap = 72;
        const topOff = sharedRefs.length ? Math.max(...sharedRefs.map((c) => c.bounds.height)) + 28 : 0;
        const n = state.doc.cases.length, cols = Math.min(2, n), rows = Math.ceil(n / cols);
        const totW = cols * bw + (cols - 1) * gap, totH = rows * bh + (rows - 1) * gap + topOff;
        const availW = Math.max(320, state.canvas.clientWidth), availH = Math.max(240, state.canvas.clientHeight);
        const zoom = Math.min(0.9, Math.max(0.1, Math.min((availW - 96) / totW, (availH - 136) / totH)));
        target = { zoom, x: availW / 2 - (totW / 2) * zoom, y: availH / 2 - (totH / 2) * zoom + topOff * zoom };
        state.glideCameraTo(target, instant ? 0 : 220);
        return;
      }
      if (cards.length > 0) {
        const { minX, minY, maxX, maxY } = cardsBounds(cards);
        const propBar = document.getElementById("proposal-bar");
        const rightInset = propBar && !propBar.classList.contains("hidden") ? (propBar.offsetWidth || 320) + 24 : 0;
        const availW = Math.max(320, state.canvas.clientWidth - rightInset);
        const zoom = Math.min(1.0, Math.max(0.12, Math.min(Math.max(240, availW - 152) / Math.max(1, maxX - minX), Math.max(240, state.canvas.clientHeight - 184) / Math.max(1, maxY - minY))));
        target = { zoom, x: availW / 2 - ((minX + maxX) / 2) * zoom, y: state.canvas.clientHeight / 2 - ((minY + maxY) / 2) * zoom };
      }
      state.glideCameraTo(target, instant ? 0 : 220);
    },
    recomputeCardPlots() {
      state.cardPlots.clear();
      for (const cardId of state.plotEnabledCards) {
        const card = state.doc.cards[cardId], ce = state.snap.cards[cardId], tab = activeTabOf(card, ce);
        if (!card?.model || !ce || !tab) continue;
        let outSym: string | null = null, limitOp: "<=" | ">=" | undefined, gateMatch: (typeof ce.gates)[number] | undefined;
        for (const g of ce.gates) {
          const gm = splitInlineComment(g.raw)[0].match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=)/);
          if (gm) { outSym = gm[1]; limitOp = gm[2] as "<=" | ">="; gateMatch = g; break; }
        }
        const candidates: { sym: string; baseNum: number; unit: string }[] = [];
        for (const line of tab.lines) {
          const lit = parseScrubLiteral(line);
          if (lit && card.model.symbols[lit.sym]?.lock !== "sacred") candidates.push({ sym: lit.sym, baseNum: lit.num, unit: lit.unit });
          else if (!outSym) { const sym = parseAssignSym(line); if (sym && !lit) outSym = sym; }
        }
        if (candidates.length === 0) continue;
        let chosen = candidates[0];
        if (outSym && candidates.length > 1) {
          const bySym = new Map(state.engine.sensitivity(card.id, outSym).filter((s) => s.inputCardId === card.id).map((s) => [s.inputSymbol, Math.abs(s.elasticity)]));
          chosen = candidates.reduce((best, cur) => (bySym.get(cur.sym) ?? 0) > (bySym.get(best.sym) ?? 0) ? cur : best);
        }
        const outLabel = outSym ?? chosen.sym, absBase = Math.abs(chosen.baseNum), span = absBase > 1e-30 ? absBase * 0.45 : 1;
        const minX = chosen.baseNum > 0 ? Math.max(absBase * 0.05, chosen.baseNum - span) : chosen.baseNum - span, maxX = chosen.baseNum + span;
        let sw: SweepResult;
        try { sw = state.engine.sweep(card.id, chosen.sym, minX, maxX, 28, chosen.unit && chosen.unit !== "1" ? chosen.unit : undefined); } catch { continue; }
        const matchedVal = sw.series[`${card.name} · ${outLabel}`] ?? sw.series[`${card.id}.${outLabel}`]
          ?? Object.entries(sw.series).find(([k]) => k.endsWith(` · ${outLabel}`) || k.endsWith(`.${outLabel}`))?.[1];
        const rawVal = matchedVal ?? Object.values(sw.series)[0], ys = rawVal?.kind === "axisSeries" ? rawVal.values : null;
        if (!ys || ys.length < 2) continue;
        const outVal = ce.symbols[outLabel]?.value, seriesUnit = rawVal?.kind === "axisSeries" ? rawVal.unit : "";
        const outputUnit = seriesUnit || (outVal && "unit" in outVal && typeof outVal.unit === "string" ? outVal.unit : "");
        const outAbs = Boolean(outVal && "absolute" in outVal && outVal.absolute);
        let limitY: number | undefined;
        if (gateMatch && matchedVal) {
          const pb = parseQtyText(gateMatch.boundFormatted), targetU = seriesUnit || (outAbs ? "°C" : "");
          if (pb) {
            if (!pb.unit && !targetU) limitY = pb.num;
            else try { limitY = state.engine.convertQuantity(pb.num, pb.unit || "1", targetU, outAbs).value; } catch { /* incompatible */ }
          }
        }
        state.cardPlots.set(card.id, { inputCardId: card.id, inputSymbol: chosen.sym, inputUnit: sw.inputUnit || chosen.unit || "1", outputLabel: outLabel, outputUnit, xs: sw.xValues, ys, currentX: chosen.baseNum, minX, maxX, limitY, limitOp });
      }
    },
    syncMediaImages() {
      for (const card of Object.values(state.doc.cards)) {
        if (card.visual?.type !== "media" || state.imageCache.has(card.visual.asset)) continue;
        const bytes = state.engine.getAsset(card.visual.asset);
        if (!bytes) continue;
        const img = new Image(); img.onload = () => state.scheduleDraw();
        img.src = URL.createObjectURL(new Blob([bytes.slice()], { type: card.visual.mime }));
        state.imageCache.set(card.visual.asset, img);
      }
    },
    syncViewCards() {
      const activeIds = new Set<string>(), active3d = new Set<string>(), activeP = new Set<string>(), activeT = new Set<string>();
      const rev = state.engine.revision(), caseStack = activeCaseStack(state), caseKey = (caseStack ?? []).join(","), dpr = window.devicePixelRatio || 1;
      for (const card of Object.values(state.doc.cards)) {
        if (card.visual?.type !== "view") continue;
        const vk = card.visual.viewKind;
        if (vk.kind === "feasibleMap2D") {
          activeIds.add(card.id);
          const w = Math.max(80, Math.round(card.bounds.width - 12)), h = Math.max(60, Math.round(computeCardHeight(card, state.snap.cards[card.id], state.cardPlots.has(card.id)) - 42));
          const lg = state.liftedGate, key = `${rev}:${caseKey}:${state.theme}:${vk.xCard}:${vk.xSymbol}:${vk.yCard}:${vk.ySymbol}:${w}x${h}:${lg ? `${lg.cardId}.${lg.gateKey}` : ""}`;
          if (state.viewMapCache.get(card.id)?.key === key) continue;
          const res = state.engine.feasibleMap2D({ xCardId: vk.xCard || undefined, xSymbol: vk.xSymbol || undefined, yCardId: vk.yCard || undefined, ySymbol: vk.ySymbol || undefined, resolution: 21, caseIds: caseStack, mutedGates: lg ? { [lg.cardId]: [lg.gateKey] } : undefined });
          const offscreen = state.viewMapCache.get(card.id)?.offscreen ?? document.createElement("canvas");
          offscreen.width = Math.round(w * dpr); offscreen.height = Math.round(h * dpr);
          const offCtx = offscreen.getContext("2d");
          if (offCtx) offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const pills = offCtx ? drawMap2DCanvas(offCtx, w, h, res, { doc: state.doc, snap: state.snap, theme: state.theme, showCrosshair: false }) : [];
          state.viewMapCache.set(card.id, { key, res, offscreen, pills });
        } else if (vk.kind === "feasibleMap3D") {
          active3d.add(card.id);
          const key = `${rev}:${caseKey}:${vk.xCard}:${vk.xSymbol}:${vk.yCard}:${vk.ySymbol}:${vk.zCard}:${vk.zSymbol}`;
          if (state.viewMap3DCache.get(card.id)?.key === key) continue;
          const res = state.engine.feasibleMap3D({ xCardId: vk.xCard || undefined, xSymbol: vk.xSymbol || undefined, yCardId: vk.yCard || undefined, ySymbol: vk.ySymbol || undefined, zCardId: vk.zCard || undefined, zSymbol: vk.zSymbol || undefined, resolution: 9, caseIds: caseStack });
          state.viewMap3DCache.set(card.id, { key, res });
        } else if (vk.kind === "pareto") {
          activeP.add(card.id);
          const key = `${rev}:${caseKey}:${vk.objective ?? ""}:${vk.maximize}`;
          if (state.viewParetoCache.get(card.id)?.key === key) continue;
          state.viewParetoCache.set(card.id, { key, res: state.engine.paretoExplore(caseStack, vk.objective ?? undefined, vk.maximize) });
        } else if (vk.kind === "tornado") {
          activeT.add(card.id);
          const key = `${rev}:${caseKey}:${vk.gateCard ?? ""}:${vk.gateLineIndex ?? ""}`;
          if (state.viewTornadoCache.get(card.id)?.key === key) continue;
          state.viewTornadoCache.set(card.id, { key, res: state.engine.varianceTornado({ gateCardId: vk.gateCard ?? undefined, gateLineIndex: vk.gateLineIndex ?? undefined, caseIds: caseStack }) });
        }
      }
      for (const id of state.viewMapCache.keys()) if (!activeIds.has(id)) { state.viewMapCache.delete(id); state.map2dCursors.delete(id); }
      for (const id of state.viewMap3DCache.keys()) if (!active3d.has(id)) { state.viewMap3DCache.delete(id); state.map3dAngles.delete(id); }
      for (const id of state.viewParetoCache.keys()) if (!activeP.has(id)) state.viewParetoCache.delete(id);
      for (const id of state.viewTornadoCache.keys()) if (!activeT.has(id)) state.viewTornadoCache.delete(id);
    },
    toggleCollapseParent(cardId) { if (state.collapsedParents.has(cardId)) state.collapsedParents.delete(cardId); else state.collapsedParents.add(cardId); state.refresh(); },
    groupSelectionIntoChip(name) {
      const cards = selectedCardsOf(state);
      if (cards.length < 2) return;
      const { minX, minY, maxX, maxY } = cardsBounds(cards);
      const tag = cards[0].tags[0] && cards.every((c) => c.tags[0] === cards[0].tags[0]) ? cards[0].tags[0] : "subsystem";
      const chipName = name?.trim() || `${tag} chip`, cx = Math.round(((minX + maxX) / 2 - 140) / 20) * 20, cy = Math.round(((minY + maxY) / 2 - 60) / 20) * 20;
      const cmds: Command[] = [
        { op: "addCard", alias: "chip_parent", card: makeCard("", chipName, { x: cx, y: cy, width: 280, height: 112 }, null, { tags: [tag] }) },
        ...cards.map((c): Command => ({ op: "updateCard", cardId: c.id, patch: { parentId: "$chip_parent" } })),
      ];
      const parentId = state.commit(cmds, `Group ${cards.length} cards into ${chipName}`).aliases["chip_parent"];
      if (parentId) { state.collapsedParents.add(parentId); state.selectCard(parentId); state.showToast(`Grouped ${cards.length} cards into "${chipName}"`); }
    },
    listBlueprints() { return listBlueprints(); },
    saveSelectionAsBlueprint(name) {
      const cards = selectedCardsOf(state);
      if (!cards.length) return null;
      const minX = Math.min(...cards.map((c) => c.bounds.x)), minY = Math.min(...cards.map((c) => c.bounds.y)), idToAlias = new Map<string, string>();
      const bpCards = cards.map((c, i) => {
        const alias = `c${i}`; idToAlias.set(c.id, alias);
        return { alias, name: c.name, dx: Math.round(c.bounds.x - minX), dy: Math.round(c.bounds.y - minY), width: Math.round(c.bounds.width), height: Math.round(c.bounds.height), tags: [...c.tags], lines: [...(activeTabOf(c, state.snap.cards[c.id])?.lines ?? [])] };
      });
      const bpLinks: BlueprintTemplate["links"] = [];
      for (const l of Object.values(state.doc.links)) {
        const fromAlias = idToAlias.get(l.from.cardId), toAlias = idToAlias.get(l.to.cardId);
        if (fromAlias && toAlias && l.from.anchor === "symbol" && l.to.anchor === "symbol") bpLinks.push({ fromAlias, fromSymbol: l.from.symbol, toAlias, toSymbol: l.to.symbol });
      }
      const bp: BlueprintTemplate = { id: `user-${Date.now().toString(36)}`, name: name.trim() || "Custom Blueprint", cards: bpCards, links: bpLinks };
      try { localStorage.setItem(BLUEPRINT_STORAGE_KEY, JSON.stringify([...readUserBlueprints(), bp])); } catch { /* ignore */ }
      state.showToast(`Saved blueprint "${bp.name}" (${bp.cards.length} cards)`);
      return bp;
    },
    stampBlueprintAt(bp, worldX, worldY) {
      const gx = Math.round(worldX / 20) * 20, gy = Math.round(worldY / 20) * 20;
      const cmds: Command[] = [
        ...bp.cards.map((c): Command => ({ op: "addCard", alias: c.alias, card: makeCard("", c.name, { x: gx + c.dx, y: gy + c.dy, width: c.width, height: c.height }, c.lines.length ? [...c.lines] : null, { tags: c.tags.length ? [...c.tags] : ["scratch"] }) })),
        ...bp.links.map((l): Command => ({ op: "addLink", link: { id: "", from: { anchor: "symbol", cardId: `$${l.fromAlias}`, symbol: l.fromSymbol }, to: { anchor: "symbol", cardId: `$${l.toAlias}`, symbol: l.toSymbol }, kind: { type: "flow" }, muted: false } })),
      ];
      const res = state.commit(cmds, `Stamp blueprint: ${bp.name}`);
      state.activeBlueprint = null; state.blueprintCursor = null; state.selectedCardIds.clear();
      for (const c of bp.cards) if (res.aliases[c.alias]) state.selectedCardIds.add(res.aliases[c.alias]);
      state.selectedLinkId = null; state.selectionChangedAt = performance.now();
      state.impact = state.selectedCardIds.size === 1 ? state.engine.impactGraph(Array.from(state.selectedCardIds)[0]) : null;
      state.showToast(`Stamped "${bp.name}" (${bp.cards.length} cards)`); state.scheduleDraw();
    },
  };

  window.addEventListener("beforeunload", (ev) => { if (state.isDirty && !state.daemonConnected) { writeAutosave(state); ev.preventDefault(); ev.returnValue = ""; } });
  return state;
}
