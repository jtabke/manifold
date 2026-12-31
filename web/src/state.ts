import { EngineClient } from "./engine/client.ts";
import type {
  BackSolveResult,
  Card,
  CardEval,
  Case,
  Command,
  CommandBatch,
  DispatchResponse,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  PlaneState,
  Proposal,
  Rect,
} from "./engine/generated/index.ts";

export const DEFAULT_PLANES: [PlaneState, PlaneState, PlaneState] = [
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
  { visible: true, opacity: 1 },
];
import {
  LITERAL_SCRUB_RE,
  computeCardHeight,
  type AlignGuides,
  type Camera,
  type CardPlotData,
  type DraftLinkState,
  type GrabAxisState,
  type HitRegion,
  type PieMenuState,
  type ProbeHudState,
  type ShadingLens,
  type ThemeId,
} from "./viewport/renderer.ts";
import { applyTheme, loadSavedThemeId } from "./viewport/theme.ts";

export const LENSES: ShadingLens[] = ["schematic", "margin", "provenance", "time"];
export type ToolMode = "select" | "card" | "link" | "ink" | "pan";

export interface BackSolvePreview {
  key: string;
  result: BackSolveResult;
  overrides: Record<string, string>;
}

export interface DaemonBridge {
  onDispatch: (batch: CommandBatch) => void;
  onUndo: () => void;
  onRedo: () => void;
  runPluginCard: (cardId: string) => Promise<void>;
}

export interface AppState {
  engine: EngineClient;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  doc: Document;
  snap: EvaluatedSnapshot;
  baselineSnap: EvaluatedSnapshot | null;
  deltaFadeUntil: number;
  backSolvePreview: BackSolvePreview | null;
  dragGhosts: Rect[] | null;
  hitRegions: HitRegion[];
  selectedCardIds: Set<string>;
  selectedLinkId: string | null;
  hoveredCardId: string | null;
  hoveredSubsystemTag: string | null;
  hoveredBundleKey: string | null;
  selectedBundleLinkIds: string[] | null;
  gateFlipRipples: Map<string, { startMs: number; pass: boolean }>;
  shadowPrices: Map<string, number> | null;
  previewMutedCards: Set<string> | null;
  impact: ImpactGraph | null;
  activeTag: string | null;
  globalPlanes: [boolean, boolean, boolean];
  theme: ThemeId;
  activeTool: ToolMode;
  showMinimap: boolean;
  outlinerTab: "tree" | "cases";
  proposalIndex: number;
  cachedCaseStatusRev: number;
  cachedCaseStatus: Map<string, { passing: number; total: number }>;
  lensIdx: number;
  inkMode: boolean;
  blinkActive: boolean;
  hoverPreviewCase: string | null;
  plotEnabledCards: Set<string>;
  cardPlots: Map<string, CardPlotData>;
  plotCursorX: Map<string, number>;
  imageCache: Map<string, HTMLImageElement>;
  proposalQueue: Map<string, Proposal>;
  proposalPreviewActive: boolean;
  registeredPlugins: string[];
  marquee: Rect | null;
  draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null;
  alignGuides: AlignGuides | null;
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  lastMouseScreen: { x: number; y: number };
  isDragging: boolean;
  daemonBridge: DaemonBridge | null;
  onCloseExplore: (() => void) | null;
  refresh: (caseOverride?: string[]) => void;
  scheduleDraw: () => void;
  showToast: (msg: string, durationMs?: number) => void;
  previewBackSolve: (opts?: { gateCardId?: string; gateLineIndex?: number }) => boolean;
  applyBackSolvePreview: () => void;
  cancelBackSolvePreview: () => void;
  setTheme: (id: ThemeId, silent?: boolean) => void;
  organizeLayout: (cardIds?: string[]) => void;
  closeAllPopovers: () => void;
  togglePopover: (el: HTMLElement) => void;
  dispatch: (batch: CommandBatch) => DispatchResponse;
  commit: (commands: Command[], summary?: string) => DispatchResponse;
  undo: () => boolean;
  redo: () => boolean;
  selectCard: (id: string, fit?: boolean) => void;
  toggleCardPlot: (id: string) => void;
  getNonNominalCase: () => Case | null;
  fitCameraToCards: (ids?: string[]) => void;
  screenToWorld: (sx: number, sy: number) => { x: number; y: number };
  worldToScreen: (wx: number, wy: number) => { x: number; y: number };
  recomputeCardPlots: () => void;
  syncMediaImages: () => void;
}

export const ASSIGN_SYM_RE = /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/;
export const parseAssignSym = (line: string): string | undefined => line.match(ASSIGN_SYM_RE)?.[1];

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
  const nextMuted = !ids.every((id) => state.doc.cards[id]?.muted);
  if (ids.length) state.commit(ids.map((cardId) => ({ op: "setMuted" as const, cardId, muted: nextMuted })), summary);
  return nextMuted;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

export function escapeHtml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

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

export function makeCase(id: string, name: string, overrides: Record<string, string> = {}): Case {
  return { id, name, status: "draft", kind: { kind: "overlay" }, overrides, tabSelections: {}, mutedCards: [], activeCounts: {}, addedCards: [], addedLinks: [] };
}

export function createAppState(
  engine: EngineClient,
  canvas: HTMLCanvasElement,
  popovers: HTMLElement[],
  toastEl: HTMLElement,
  btnZoom: HTMLButtonElement,
  onRefresh: (caseOverride?: string[]) => void,
  onScheduleDraw: () => void,
): AppState {
  let toastTimer: number | null = null;

  const state: AppState = {
    engine,
    canvas,
    ctx: canvas.getContext("2d")!,
    camera: { x: 40, y: 30, zoom: 1 },
    doc: engine.document(),
    snap: engine.evaluateActive(),
    baselineSnap: null,
    deltaFadeUntil: 0,
    backSolvePreview: null,
    dragGhosts: null,
    hitRegions: [],
    selectedCardIds: new Set<string>(),
    selectedLinkId: null,
    hoveredCardId: null,
    hoveredSubsystemTag: null,
    hoveredBundleKey: null,
    selectedBundleLinkIds: null,
    gateFlipRipples: new Map(),
    shadowPrices: null,
    previewMutedCards: null,
    impact: null,
    activeTag: null,
    globalPlanes: [true, true, true],
    theme: loadSavedThemeId(),
    activeTool: "select",
    showMinimap: false,
    outlinerTab: "tree",
    proposalIndex: 0,
    cachedCaseStatusRev: -1,
    cachedCaseStatus: new Map(),
    lensIdx: 0,
    inkMode: false,
    blinkActive: false,
    hoverPreviewCase: null,
    plotEnabledCards: new Set<string>(),
    cardPlots: new Map<string, CardPlotData>(),
    plotCursorX: new Map<string, number>(),
    imageCache: new Map<string, HTMLImageElement>(),
    proposalQueue: new Map<string, Proposal>(),
    proposalPreviewActive: false,
    registeredPlugins: [],
    marquee: null,
    draftLink: null,
    grabAxis: null,
    alignGuides: null,
    pieMenu: null,
    probe: null,
    scrubLabel: null,
    lastMouseScreen: { x: 400, y: 300 },
    isDragging: false,
    daemonBridge: null,
    onCloseExplore: null,

    refresh(caseOverride) { onRefresh(caseOverride); },
    scheduleDraw() { onScheduleDraw(); },
    showToast(msg, durationMs = 2400) {
      toastEl.textContent = msg;
      toastEl.classList.remove("hidden");
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), durationMs);
    },
    previewBackSolve(opts) {
      state.onCloseExplore?.();
      const key = opts?.gateCardId !== undefined && opts.gateLineIndex !== undefined
        ? `${opts.gateCardId}:${opts.gateLineIndex}` : "all";
      if (state.backSolvePreview?.key === key) {
        state.applyBackSolvePreview();
        return true;
      }
      const caseIds = state.snap.activeCases.length ? state.snap.activeCases : undefined;
      const res = state.engine.backSolve({
        ...(opts?.gateCardId !== undefined ? { gateCardId: opts.gateCardId, gateLineIndex: opts.gateLineIndex } : {}),
        targetMarginPct: 2,
        caseIds,
      });
      if (res.adjustments.length === 0) return false;
      state.baselineSnap = state.baselineSnap ?? state.snap;
      state.deltaFadeUntil = 0;
      state.backSolvePreview = { key, result: res, overrides: res.overrides };
      state.snap = state.engine.previewCaseOverlay({ overrides: res.overrides });
      const parts = res.adjustments.slice(0, 3).map((a) =>
        `${a.symbol} ${a.beforeFormatted} → ${a.afterFormatted} (${a.deltaPct >= 0 ? "+" : ""}${a.deltaPct.toFixed(0)}%)`,
      );
      const more = res.adjustments.length > 3 ? ` +${res.adjustments.length - 3} more` : "";
      const hint = key === "all" ? "press Enter to apply, Esc to cancel" : "click gate again or press Enter to apply, Esc to cancel";
      state.showToast(`Back-Solve Preview: ${parts.join(", ")}${more} — ${hint}`, 5500);
      state.scheduleDraw();
      return true;
    },
    applyBackSolvePreview() {
      const prev = state.backSolvePreview;
      if (!prev) return;
      const prevBaseline = state.baselineSnap;
      state.backSolvePreview = null;
      const activeCase = state.getNonNominalCase();
      if (activeCase) {
        state.commit(
          [{ op: "upsertCase", case: { ...activeCase, overrides: { ...activeCase.overrides, ...prev.overrides } } }],
          `Back-Solve (${activeCase.name})`,
        );
      } else {
        const byCard = new Map<string, Array<{ sym: string; rhs: string }>>();
        for (const [k, rhs] of Object.entries(prev.overrides)) {
          const dot = k.indexOf(".");
          if (dot <= 0) continue;
          const cid = k.slice(0, dot), sym = k.slice(dot + 1);
          const list = byCard.get(cid) ?? [];
          list.push({ sym, rhs });
          byCard.set(cid, list);
        }
        const cmds: Command[] = [];
        for (const [cardId, items] of byCard) {
          const tab = activeTabOf(state.doc.cards[cardId], state.snap.cards[cardId]);
          if (!tab) continue;
          const nextLines = [...tab.lines];
          let changed = false;
          for (const { sym, rhs } of items) {
            const idx = nextLines.findIndex((l) => l.match(LITERAL_SCRUB_RE)?.[1] === sym);
            if (idx < 0) continue;
            const m = nextLines[idx].match(LITERAL_SCRUB_RE)!;
            const parts = m[4] ? rhs.match(/^(-?[\d.eE+-]+)(.*)$/) : null;
            nextLines[idx] = `${m[1]} ${m[2]} ${parts ? `${parts[1]} ${m[4]} ${m[5]}${parts[2]}` : rhs}`;
            changed = true;
          }
          if (changed) cmds.push({ op: "patchTabLines", cardId, tabId: tab.id, lines: nextLines });
        }
        if (cmds.length > 0) state.commit(cmds, "Apply Back-Solve");
        else state.refresh();
      }
      if (prevBaseline) {
        state.baselineSnap = prevBaseline;
        state.deltaFadeUntil = performance.now() + 800;
        state.scheduleDraw();
      }
      state.showToast(
        `Applied Back-Solve (${prev.result.adjustments.length} knob${prev.result.adjustments.length === 1 ? "" : "s"}, ${prev.result.afterPassingGates}/${prev.result.totalGates} gates passing)`,
      );
    },
    cancelBackSolvePreview() {
      if (!state.backSolvePreview) return;
      state.backSolvePreview = null;
      state.baselineSnap = null;
      state.deltaFadeUntil = 0;
      state.refresh();
      state.showToast("Back-Solve preview cancelled");
    },
    setTheme(id, silent = false) {
      const def = applyTheme(id);
      state.theme = def.id;
      if (!silent) state.showToast(`Theme: ${def.name}`);
      state.scheduleDraw();
    },
    organizeLayout(cardIds) {
      const target =
        cardIds && cardIds.length >= 2
          ? cardIds
          : state.selectedCardIds.size >= 2
            ? Array.from(state.selectedCardIds)
            : undefined;
      const batch = state.engine.autoOrganizeBatch(target);
      if (batch.commands.length === 0) return;
      state.dispatch(batch);
      state.refresh();
      if (!target) state.fitCameraToCards();
      state.showToast(
        target ? `Organized ${target.length} selected cards` : "Organized workspace by signal flow",
      );
    },
    closeAllPopovers() {
      const paretoWasOpen = popovers.some((p) => p.id === "pareto-popover" && !p.classList.contains("hidden"));
      for (const p of popovers) p.classList.add("hidden");
      if (paretoWasOpen) state.onCloseExplore?.();
    },
    togglePopover(target) {
      const wasHidden = target.classList.contains("hidden");
      const paretoWasOpen = popovers.some((p) => p.id === "pareto-popover" && !p.classList.contains("hidden"));
      for (const p of popovers) p.classList.add("hidden");
      if (wasHidden) target.classList.remove("hidden");
      if (paretoWasOpen && (target.id !== "pareto-popover" || !wasHidden)) state.onCloseExplore?.();
    },
    dispatch(batch) {
      const res = state.engine.dispatch(batch);
      state.daemonBridge?.onDispatch(batch);
      return res;
    },
    commit(commands, summary) {
      const res = state.dispatch({
        expectedRevision: state.engine.revision(),
        ...(summary ? { summary } : {}),
        commands,
      });
      state.refresh();
      return res;
    },
    undo() {
      const changed = state.engine.undo();
      if (changed) state.daemonBridge?.onUndo();
      return changed;
    },
    redo() {
      const changed = state.engine.redo();
      if (changed) state.daemonBridge?.onRedo();
      return changed;
    },
    selectCard(id, fit = false) {
      state.selectedCardIds.clear();
      state.selectedCardIds.add(id);
      state.selectedLinkId = null;
      state.impact = state.engine.impactGraph(id);
      if (fit) state.fitCameraToCards([id]);
      else state.scheduleDraw();
    },
    toggleCardPlot(id) {
      if (state.plotEnabledCards.has(id)) state.plotEnabledCards.delete(id);
      else state.plotEnabledCards.add(id);
      state.recomputeCardPlots();
      state.scheduleDraw();
    },
    getNonNominalCase() {
      const cid = state.snap.activeCases[0];
      if (!cid) return null;
      const baseId = state.doc.cases[0]?.id;
      if (cid === baseId || cid === "nominal") return null;
      return state.doc.cases.find((c) => c.id === cid) ?? null;
    },
    screenToWorld(sx, sy) {
      return { x: (sx - state.camera.x) / state.camera.zoom, y: (sy - state.camera.y) / state.camera.zoom };
    },
    worldToScreen(wx, wy) {
      return { x: wx * state.camera.zoom + state.camera.x, y: wy * state.camera.zoom + state.camera.y };
    },
    fitCameraToCards(ids) {
      const cards = ids?.length ? ids.map((id) => state.doc.cards[id]).filter(Boolean) : Object.values(state.doc.cards);
      if (cards.length === 0) {
        state.camera = { x: 40, y: 30, zoom: 1 };
        btnZoom.textContent = "100%";
        state.scheduleDraw();
        return;
      }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const c of cards) {
        const ch = computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id));
        minX = Math.min(minX, c.bounds.x);
        minY = Math.min(minY, c.bounds.y);
        maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
        maxY = Math.max(maxY, c.bounds.y + ch);
      }
      let rightInset = 0;
      for (const id of ["pareto-popover", "proposal-bar"]) {
        const el = document.getElementById(id);
        if (el && !el.classList.contains("hidden")) rightInset = Math.max(rightInset, (el.offsetWidth || 320) + 24);
      }
      const availW = Math.max(320, state.canvas.clientWidth - rightInset);
      const vw = Math.max(240, availW - 152);
      const vh = Math.max(240, state.canvas.clientHeight - 184);
      state.camera.zoom = Math.min(1.0, Math.max(0.12, Math.min(vw / Math.max(1, maxX - minX), vh / Math.max(1, maxY - minY))));
      state.camera.x = availW / 2 - ((minX + maxX) / 2) * state.camera.zoom;
      state.camera.y = state.canvas.clientHeight / 2 - ((minY + maxY) / 2) * state.camera.zoom;
      btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;
      state.scheduleDraw();
    },
    recomputeCardPlots() {
      state.cardPlots.clear();
      for (const cardId of state.plotEnabledCards) {
        const card = state.doc.cards[cardId];
        const ce = state.snap.cards[cardId];
        const tab = activeTabOf(card, ce);
        if (!card?.model || !ce || !tab) continue;

        let outSym: string | null = null;
        let limitY: number | undefined;
        let limitOp: "<=" | ">=" | undefined;
        for (const line of tab.lines) {
          const gm = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)/);
          if (gm) { outSym = gm[1]; limitOp = gm[2] as "<=" | ">="; limitY = Number(gm[3]); break; }
        }
        if (!outSym) {
          for (const line of tab.lines) {
            const sym = parseAssignSym(line);
            if (sym && !LITERAL_SCRUB_RE.test(line)) outSym = sym;
          }
        }

        const candidates: { sym: string; baseNum: number; unit: string }[] = [];
        for (const line of tab.lines) {
          const m = line.match(LITERAL_SCRUB_RE);
          if (!m || card.model.symbols[m[1]]?.lock === "sacred") continue;
          const n = Number(m[3]);
          if (Number.isFinite(n)) candidates.push({ sym: m[1], baseNum: n, unit: (m[6] ?? "").trim() || "1" });
        }
        if (candidates.length === 0) continue;

        let chosen = candidates[0];
        if (outSym && candidates.length > 1) {
          const bySym = new Map(
            state.engine.sensitivity(card.id, outSym)
              .filter((s) => s.inputCardId === card.id)
              .map((s) => [s.inputSymbol, Math.abs(s.elasticity)]),
          );
          chosen = candidates.reduce((best, cur) =>
            (bySym.get(cur.sym) ?? 0) > (bySym.get(best.sym) ?? 0) ? cur : best,
          );
        }
        const outLabel = outSym ?? chosen.sym;
        const absBase = Math.abs(chosen.baseNum);
        const span = absBase > 1e-30 ? absBase * 0.45 : 1;
        const minX = chosen.baseNum > 0 ? Math.max(absBase * 0.05, chosen.baseNum - span) : chosen.baseNum - span;
        const maxX = chosen.baseNum + span;
        const sw = state.engine.sweep(card.id, chosen.sym, minX, maxX, 25);
        const rawVal =
          sw.series[`${card.name} · ${outLabel}`] ??
          sw.series[`${card.id}.${outLabel}`] ??
          Object.entries(sw.series).find(([k]) => k.endsWith(` · ${outLabel}`) || k.endsWith(`.${outLabel}`))?.[1] ??
          Object.values(sw.series)[0];
        const ys = rawVal?.kind === "axisSeries" ? rawVal.values : null;
        if (!ys || ys.length < 2) continue;

        const outVal = ce.symbols[outLabel]?.value;
        const outputUnit = outVal && "unit" in outVal && typeof outVal.unit === "string"
          ? outVal.unit : rawVal?.kind === "axisSeries" && rawVal.unit ? rawVal.unit : "";
        state.cardPlots.set(card.id, {
          inputCardId: card.id, inputSymbol: chosen.sym, inputUnit: sw.inputUnit || chosen.unit,
          outputLabel: outLabel, outputUnit, xs: sw.xValues, ys, currentX: chosen.baseNum, minX, maxX, limitY, limitOp,
        });
      }
    },
    syncMediaImages() {
      for (const card of Object.values(state.doc.cards)) {
        if (card.visual?.type === "media" && !state.imageCache.has(card.visual.asset)) {
          const bytes = state.engine.getAsset(card.visual.asset);
          if (bytes) {
            const img = new Image();
            img.onload = () => state.scheduleDraw();
            img.src = URL.createObjectURL(new Blob([bytes.slice()], { type: card.visual.mime }));
            state.imageCache.set(card.visual.asset, img);
          }
        }
      }
    },
  };

  return state;
}
