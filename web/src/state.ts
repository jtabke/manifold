import { EngineClient } from "./engine/client.ts";
import type {
  CommandBatch,
  DispatchResponse,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  Proposal,
  Rect,
} from "./engine/generated/index.ts";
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
  failingGateCursor: number;
  proposalIndex: number;
  cachedCaseStatusRev: number;
  cachedCaseStatus: Map<string, { passing: number; total: number }>;
  lensIdx: number;
  inkMode: boolean;
  blinkActive: boolean;
  hoverPreviewCase: string | null;
  plotEnabledCards: Set<string>;
  cardPlots: Map<string, CardPlotData>;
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
  refresh: (caseOverride?: string[]) => void;
  scheduleDraw: () => void;
  showToast: (msg: string) => void;
  setTheme: (id: ThemeId, silent?: boolean) => void;
  organizeLayout: (cardIds?: string[]) => void;
  closeAllPopovers: () => void;
  togglePopover: (el: HTMLElement) => void;
  dispatch: (batch: CommandBatch) => DispatchResponse;
  undo: () => boolean;
  redo: () => boolean;
  fitCameraToCards: (ids?: string[]) => void;
  screenToWorld: (sx: number, sy: number) => { x: number; y: number };
  worldToScreen: (wx: number, wy: number) => { x: number; y: number };
  recomputeCardPlots: () => void;
  syncMediaImages: () => void;
}

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

export function escapeHtml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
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
    failingGateCursor: 0,
    proposalIndex: 0,
    cachedCaseStatusRev: -1,
    cachedCaseStatus: new Map(),
    lensIdx: 0,
    inkMode: false,
    blinkActive: false,
    hoverPreviewCase: null,
    plotEnabledCards: new Set<string>(),
    cardPlots: new Map<string, CardPlotData>(),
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

    refresh(caseOverride?: string[]) {
      onRefresh(caseOverride);
    },
    scheduleDraw() {
      onScheduleDraw();
    },
    showToast(msg: string) {
      toastEl.textContent = msg;
      toastEl.classList.remove("hidden");
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 2400);
    },
    setTheme(id: ThemeId, silent = false) {
      const def = applyTheme(id);
      state.theme = def.id;
      if (!silent) state.showToast(`Theme: ${def.name}`);
      state.scheduleDraw();
    },
    organizeLayout(cardIds?: string[]) {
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
      for (const el of popovers) el.classList.add("hidden");
    },
    togglePopover(el: HTMLElement) {
      const wasHidden = el.classList.contains("hidden");
      for (const p of popovers) p.classList.add("hidden");
      if (wasHidden) el.classList.remove("hidden");
    },
    dispatch(batch: CommandBatch): DispatchResponse {
      const res = state.engine.dispatch(batch);
      state.daemonBridge?.onDispatch(batch);
      return res;
    },
    undo(): boolean {
      const changed = state.engine.undo();
      if (changed) state.daemonBridge?.onUndo();
      return changed;
    },
    redo(): boolean {
      const changed = state.engine.redo();
      if (changed) state.daemonBridge?.onRedo();
      return changed;
    },
    screenToWorld(sx: number, sy: number) {
      return {
        x: (sx - state.camera.x) / state.camera.zoom,
        y: (sy - state.camera.y) / state.camera.zoom,
      };
    },
    worldToScreen(wx: number, wy: number) {
      return {
        x: wx * state.camera.zoom + state.camera.x,
        y: wy * state.camera.zoom + state.camera.y,
      };
    },
    fitCameraToCards(ids?: string[]) {
      const cards =
        ids && ids.length > 0
          ? ids.map((id) => state.doc.cards[id]).filter(Boolean)
          : Object.values(state.doc.cards);
      if (cards.length === 0) {
        state.camera.x = 40;
        state.camera.y = 30;
        state.camera.zoom = 1;
        btnZoom.textContent = "100%";
        state.scheduleDraw();
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const c of cards) {
        const ch = computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id));
        minX = Math.min(minX, c.bounds.x);
        minY = Math.min(minY, c.bounds.y);
        maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
        maxY = Math.max(maxY, c.bounds.y + ch);
      }
      const padX = 76;
      const padY = 92;
      const vw = Math.max(320, state.canvas.clientWidth - padX * 2);
      const vh = Math.max(240, state.canvas.clientHeight - padY * 2);
      const bw = Math.max(1, maxX - minX);
      const bh = Math.max(1, maxY - minY);
      state.camera.zoom = Math.min(1.12, Math.max(0.12, Math.min(vw / bw, vh / bh)));
      state.camera.x = state.canvas.clientWidth / 2 - ((minX + maxX) / 2) * state.camera.zoom;
      state.camera.y = state.canvas.clientHeight / 2 - ((minY + maxY) / 2) * state.camera.zoom;
      btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;
      state.scheduleDraw();
    },
    recomputeCardPlots() {
      state.cardPlots.clear();
      for (const cardId of state.plotEnabledCards) {
        const card = state.doc.cards[cardId];
        const ce = state.snap.cards[cardId];
        if (!card?.model || !ce) continue;
        const tabId = ce.activeTab ?? card.model.activeTab;
        const tab = card.model.tabs.find((t) => t.id === tabId) ?? card.model.tabs[0];
        if (!tab) continue;

        let outSym: string | null = null;
        let limitY: number | undefined;
        let limitOp: "<=" | ">=" | undefined;
        for (const line of tab.lines) {
          const gm = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=)\s*(-?[\d.]+)/);
          if (gm) {
            outSym = gm[1];
            limitOp = gm[2] as "<=" | ">=";
            limitY = Number(gm[3]);
            break;
          }
        }
        if (!outSym) {
          for (const line of tab.lines) {
            const m = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
            if (m && !LITERAL_SCRUB_RE.test(line)) outSym = m[1];
          }
        }

        const candidates: { sym: string; baseNum: number; unit: string }[] = [];
        for (const line of tab.lines) {
          const m = line.match(LITERAL_SCRUB_RE);
          if (!m) continue;
          const sym = m[1];
          if (card.model.symbols[sym]?.lock === "sacred") continue;
          const n = Number(m[3]);
          if (Number.isFinite(n)) {
            candidates.push({ sym, baseNum: n, unit: (m[6] ?? "").trim() || "1" });
          }
        }
        if (candidates.length === 0) continue;

        let chosen = candidates[0];
        if (outSym && candidates.length > 1) {
          const sens = state.engine.sensitivity(card.id, outSym);
          const bySym = new Map(
            sens
              .filter((s) => s.inputCardId === card.id)
              .map((s) => [s.inputSymbol, Math.abs(s.elasticity)]),
          );
          chosen = candidates.reduce((best, cur) =>
            (bySym.get(cur.sym) ?? 0) > (bySym.get(best.sym) ?? 0) ? cur : best,
          );
        }
        const inputSym = chosen.sym;
        const baseNum = chosen.baseNum;
        const inputUnit = chosen.unit;
        const outLabel = outSym ?? inputSym;
        const outKey = `${card.id}.${outLabel}`;

        const span = Math.max(Math.abs(baseNum) * 0.45, 5);
        const minX = Math.max(1e-3, baseNum - span);
        const maxX = baseNum + span;
        const sw = state.engine.sweep(card.id, inputSym, minX, maxX, 25);
        const exactKey = `${card.name} · ${outLabel}`;
        const rawVal =
          sw.series[exactKey] ??
          sw.series[outKey] ??
          Object.entries(sw.series).find(
            ([k]) => k.endsWith(` · ${outLabel}`) || k.endsWith(`.${outLabel}`),
          )?.[1] ??
          Object.values(sw.series)[0];
        const ys = rawVal && rawVal.kind === "axisSeries" ? rawVal.values : null;
        if (!ys || ys.length < 2) continue;

        state.cardPlots.set(card.id, {
          inputCardId: card.id,
          inputSymbol: inputSym,
          inputUnit: sw.inputUnit || inputUnit,
          outputLabel: outLabel,
          xs: sw.xValues,
          ys,
          currentX: baseNum,
          minX,
          maxX,
          limitY,
          limitOp,
        });
      }
    },
    syncMediaImages() {
      for (const card of Object.values(state.doc.cards)) {
        if (card.visual?.type === "media" && !state.imageCache.has(card.visual.asset)) {
          const bytes = state.engine.getAsset(card.visual.asset);
          if (bytes) {
            const blob = new Blob([bytes.slice()], { type: card.visual.mime });
            const img = new Image();
            img.onload = () => state.scheduleDraw();
            img.src = URL.createObjectURL(blob);
            state.imageCache.set(card.visual.asset, img);
          }
        }
      }
    },
  };

  return state;
}
