import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "./style.css";
import { EngineClient } from "./engine/client.ts";
import type { EvaluatedSnapshot, Point2D, Rect } from "./engine/generated/index.ts";
import { seedActuatorDrive, seedDroneEvtol, seedFullOutpost, seedLunarBase } from "./engine/lunarStarter.ts";
import { $, activeTabOf, convertValueToUnit, createAppState, decodeShareDoc, LENSES, restoreAutosaveIfPresent } from "./state.ts";
import { parseQtyText, parseScrubLiteral } from "./viewport/mathFormat.ts";
import { initDaemonSync, rebaseCurrentProposal } from "./ui/daemonSync.ts";
import { initHud, type HudController } from "./ui/hud.ts";
import { initWorkspace, type WorkspaceController, type WorkspacePreset } from "./ui/workspace.ts";
import { initInteractions } from "./viewport/interactions.ts";
import { playGameTone } from "./viewport/overlays.ts";
import { renderCanvas } from "./viewport/renderer.ts";

async function boot(): Promise<void> {
  const engine = await EngineClient.create("evtol-quadrotor");
  seedDroneEvtol(engine);

  const canvas = $<HTMLCanvasElement>("canvas"), toastEl = $("toast"), btnZoom = $<HTMLButtonElement>("btn-zoom");
  const popovers = ["file-menu", "context-menu", "case-popover", "tag-popover", "trust-popover", "gates-popover", "help-popover", "spawn-palette"].map($);

  let hud!: HudController;
  let workspace!: WorkspaceController;
  let rafPending = false;
  let propSnapCache: { key: string; snap: EvaluatedSnapshot } | null = null;

  const state = createAppState(
    engine, canvas, popovers, toastEl, btnZoom,
    (caseOverride?: string[]) => {
      const prevSnap = state.snap;
      state.doc = state.engine.document();
      state.snap = state.engine.evaluateActive(caseOverride);
      const now = performance.now();
      if (prevSnap && state.baselineSnap === null && !state.blinkActive && !state.backSolvePreview && prevSnap.activeCases.join(",") !== state.snap.activeCases.join(",")) {
        state.baselineSnap = prevSnap; state.deltaFadeUntil = now + 800;
      }
      for (const [cid, nextCe] of Object.entries(state.snap.cards)) {
        const prevCe = prevSnap?.cards[cid];
        if (!prevCe || !nextCe.gates.length) continue;
        const prevFail = prevCe.gates.some((g) => !g.pass), nextFail = nextCe.gates.some((g) => !g.pass);
        if (prevFail !== nextFail) { state.gateFlipRipples.set(cid, { startMs: now, pass: !nextFail }); playGameTone(!nextFail ? "pass" : "fail"); }
      }
      const [onlyId] = state.selectedCardIds;
      state.impact = state.selectedCardIds.size === 1 && state.doc.cards[onlyId] ? state.engine.impactGraph(onlyId) : null;
      state.failingLevers.clear();
      if (state.snap.totalGates > 0 && state.snap.passingGates < state.snap.totalGates && !state.backSolvePreview) {
        try {
          const bs = state.engine.backSolve({ targetMarginPct: 2, caseIds: caseOverride ?? (state.doc.activeCases.length ? state.doc.activeCases : undefined) });
          for (const a of bs.adjustments.slice(0, 4)) {
            if (Math.abs(a.deltaPct) > 0.01) state.failingLevers.set(`${a.cardId}.${a.symbol}`, a.deltaPct > 0 ? "up" : "down");
          }
        } catch { /* ignore */ }
      }
      let envKey = `${state.doc.revision}:${state.snap.activeCases.join(",")}:${state.snap.totalGates}`;
      if (state.snap.totalGates > 0 && (state as unknown as { _envKey?: string })._envKey !== envKey) {
        (state as unknown as { _envKey?: string })._envKey = envKey;
        state.knobEnvelopes.clear();
        let swept = 0;
        for (const card of Object.values(state.doc.cards)) {
          if (swept >= 16 || !card.model || card.muted || card.visual?.type === "view") continue;
          const tab = activeTabOf(card, state.snap.cards[card.id]);
          if (!tab) continue;
          for (const line of tab.lines) {
            if (swept >= 16) break;
            const lit = parseScrubLiteral(line);
            if (!lit || card.model.symbols[lit.sym]?.lock === "sacred") continue;
            const lo = lit.num > 0 ? lit.num * 0.45 : lit.num < 0 ? lit.num * 1.55 : -10;
            const hi = lit.num > 0 ? lit.num * 1.55 : lit.num < 0 ? lit.num * 0.45 : 10;
            try {
              const sw = state.engine.sweep(card.id, lit.sym, lo, hi, 15, lit.unit && lit.unit !== "1" ? lit.unit : undefined);
              if (sw.passingGates.length >= 2) {
                const passMask = sw.passingGates.map((p) => p >= state.snap.totalGates);
                state.knobEnvelopes.set(`${card.id}.${lit.sym}`, { min: lo, max: hi, passMask, curFrac: (lit.num - lo) / Math.max(1e-12, hi - lo) });
                swept++;
              }
            } catch { /* ignore */ }
          }
        }
      } else if (state.snap.totalGates === 0) state.knobEnvelopes.clear();
      state.syncMediaImages(); state.syncViewCards(); state.recomputeCardPlots();
      state.conceptSnapshots.clear();
      if (state.conceptBoardMode && state.doc.cases.length > 1) {
        const curId = state.snap.activeCases[0];
        for (const k of state.doc.cases) state.conceptSnapshots.set(k.id, k.id === curId ? state.snap : state.engine.evaluateActive([k.id]));
      }
      hud.renderHud();
      workspace?.sync();
      state.scheduleDraw();
    },
    () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        const nowMs = performance.now();
        let hasActiveCameraAnim = false;
        if (state.cameraAnim) {
          const anim = state.cameraAnim, t = anim.durationMs > 0 ? Math.min(1, Math.max(0, (nowMs - anim.startMs) / anim.durationMs)) : 1;
          if (t >= 1) { state.camera = { ...anim.to }; state.cameraAnim = null; btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`; }
          else {
            const e = 1 - (1 - t) ** 3;
            state.camera = { x: anim.from.x + (anim.to.x - anim.from.x) * e, y: anim.from.y + (anim.to.y - anim.from.y) * e, zoom: anim.from.zoom + (anim.to.zoom - anim.from.zoom) * e };
            hasActiveCameraAnim = true;
          }
        }
        let deltaAlpha = 0, hasActiveDeltaFade = false;
        if (state.baselineSnap !== null) {
          if (state.deltaFadeUntil > 0) {
            const rem = state.deltaFadeUntil - nowMs;
            if (rem <= 0) { state.baselineSnap = null; state.deltaFadeUntil = 0; }
            else { deltaAlpha = Math.max(0, Math.min(1, rem / 800)); hasActiveDeltaFade = true; }
          } else deltaAlpha = 1;
        }
        const proposalCardIds = new Set<string>(), proposalGhostRects: Rect[] = [], proposalGhostLinks: Array<{ from: Point2D; to: Point2D }> = [];
        for (const p of state.proposalQueue.values()) {
          for (const id of [...p.diff.addedCards, ...p.diff.updatedCards, ...p.diff.removedCards]) proposalCardIds.add(id);
          if (state.proposalPreviewActive) {
            const ghostByKey = new Map<string, Rect>();
            for (const cmd of p.batch.commands) {
              if (cmd.op === "addCard" && !state.doc.cards[cmd.card.id]) {
                proposalGhostRects.push(cmd.card.bounds);
                if (cmd.alias) ghostByKey.set(`$${cmd.alias}`, cmd.card.bounds);
                if (cmd.card.id) ghostByKey.set(cmd.card.id, cmd.card.bounds);
              }
            }
            const resolveRect = (id: string) => ghostByKey.get(id) ?? state.doc.cards[id]?.bounds;
            for (const cmd of p.batch.commands) {
              if (cmd.op === "addLink") {
                const f = resolveRect(cmd.link.from.cardId), t = resolveRect(cmd.link.to.cardId);
                if (f && t) proposalGhostLinks.push({ from: { x: f.x + f.width, y: f.y + f.height * 0.5 }, to: { x: t.x, y: t.y + t.height * 0.5 } });
              }
            }
          }
        }
        const proposalMap2DPoints = new Map<string, { x: number; y: number }>(), proposalMap3DPoints = new Map<string, { x: number; y: number; z: number }>();
        if (state.proposalQueue.size > 0 && (state.viewMapCache.size > 0 || state.viewMap3DCache.size > 0)) {
          const props = Array.from(state.proposalQueue.values()), p = props[Math.min(state.proposalIndex, props.length - 1)];
          const pKey = `${p.proposalId}:${state.doc.revision}`;
          if (propSnapCache?.key !== pKey) {
            try { propSnapCache = { key: pKey, snap: state.engine.previewBatch(p.batch) }; } catch { propSnapCache = null; }
          }
          const ps = propSnapCache?.snap;
          const axisVal = (cid: string, sym: string, unit: string, fallback: number) => {
            const fmt = ps?.cards[cid]?.symbols[sym]?.formatted;
            const parsed = fmt ? parseQtyText(fmt) : null;
            return parsed ? convertValueToUnit(state, parsed.num, parsed.unit || "1", unit || "1", cid, sym, 6) : fallback;
          };
          if (ps) {
            for (const [id, c] of state.viewMapCache) proposalMap2DPoints.set(id, { x: axisVal(c.res.xCardId, c.res.xSymbol, c.res.xUnit, c.res.xCurrent), y: axisVal(c.res.yCardId, c.res.ySymbol, c.res.yUnit, c.res.yCurrent) });
            for (const [id, c] of state.viewMap3DCache) proposalMap3DPoints.set(id, { x: axisVal(c.res.xCardId, c.res.xSymbol, c.res.xUnit, c.res.xCurrent), y: axisVal(c.res.yCardId, c.res.ySymbol, c.res.yUnit, c.res.yCurrent), z: axisVal(c.res.zCardId, c.res.zSymbol, c.res.zUnit, c.res.zCurrent) });
          }
        }
        const renderPayload = { ...state, deltaAlpha, nowMs, lens: LENSES[state.lensIdx], proposalGhostRects, proposalGhostLinks, proposalCardIds, proposalMap2DPoints, proposalMap3DPoints };
        state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        state.hitRegions = renderCanvas(state.ctx, w, h, renderPayload);
        workspace?.drawSecondaryCanvases(renderPayload);
        hud.positionSelectionBar();
        let hasActiveRipple = false;
        for (const [cid, r] of state.gateFlipRipples.entries()) {
          if (nowMs - r.startMs < 900) hasActiveRipple = true; else state.gateFlipRipples.delete(cid);
        }
        const hasActiveFlowPulse = !document.hidden && Object.values(state.doc.links).some((l) => !l.muted && l.kind.type === "flow");
        if (hasActiveCameraAnim || hasActiveRipple || hasActiveDeltaFade || hasActiveFlowPulse) state.scheduleDraw();
      });
    },
  );

  hud = initHud(state);
  workspace = initWorkspace(state, hud);
  document.getElementById("btn-explore")!.onclick = () => workspace.togglePreset("trade");
  document.getElementById("status-errors")!.onclick = () => hud.jumpToFirstError();
  initInteractions(state, hud);
  const params = new URLSearchParams(window.location.search);
  const hasDaemon = params.has("daemon");
  if (hasDaemon) initDaemonSync(state);
  else if (window.location.hash.startsWith("#doc=")) {
    try {
      const bytes = await decodeShareDoc(window.location.hash.slice(5));
      state.engine.loadArchive(bytes);
      state.doc = state.engine.document(); state.snap = state.engine.evaluateActive();
      state.cachedCaseStatusRev = -1; state.isDirty = false;
      state.showToast("Loaded shared workspace from link");
    } catch { state.showToast("Invalid share link — loaded default workspace", 3200); }
  } else if (params.get("preset")) {
    const preset = params.get("preset")!.toLowerCase();
    if (preset === "actuator") { state.engine = await EngineClient.create("actuator-drive"); seedActuatorDrive(state.engine); }
    else if (preset === "lunar") { state.engine = await EngineClient.create("lunar-south-pole"); seedLunarBase(state.engine); }
    else if (preset === "outpost") { state.engine = await EngineClient.create("lunar-outpost-22"); seedFullOutpost(state.engine); }
    state.cachedCaseStatusRev = -1; state.isDirty = false;
  } else if (restoreAutosaveIfPresent(state)) state.showToast("Restored autosaved workspace");
  const btnRebase = document.getElementById("btn-rebase-proposal");
  if (btnRebase && !btnRebase.onclick) btnRebase.onclick = () => { void rebaseCurrentProposal(state); };
  state.setTheme(state.theme, true);
  if (document.fonts) {
    const specs = ['500 12px "Inter Variable"', '600 12px "Inter Variable"', '400 11px "JetBrains Mono Variable"', '500 11px "JetBrains Mono Variable"', '600 11px "JetBrains Mono Variable"', 'italic 400 11px "JetBrains Mono Variable"'];
    void Promise.all(specs.map((f) => document.fonts.load(f))).then(() => state.scheduleDraw());
    void document.fonts.ready.then(() => state.scheduleDraw());
  }

  window.addEventListener("resize", () => state.scheduleDraw());
  (window as unknown as Record<string, unknown>).__MANIFOLD__ = {
    getEngine: () => state.engine, get engine() { return state.engine; },
    refreshFromEngine: () => state.refresh(),
    setTheme: (id: typeof state.theme) => { state.setTheme(id, true); hud.renderHud(); },
    getTheme: () => state.theme,
    loadOutpost: async () => {
      state.engine = await EngineClient.create("lunar-outpost-22"); seedFullOutpost(state.engine);
      state.selectedCardIds.clear(); state.cachedCaseStatusRev = -1; state.refresh(); state.fitCameraToCards(undefined, true);
    },
    setZoom: (z: number, centerWorld?: { x: number; y: number }) => {
      state.cancelCameraAnim(); state.camera.zoom = z;
      if (centerWorld) { state.camera.x = canvas.clientWidth / 2 - centerWorld.x * z; state.camera.y = canvas.clientHeight / 2 - centerWorld.y * z; }
      hud.renderHud(); state.scheduleDraw();
    },
    organize: (ids?: string[]) => state.organizeLayout(ids),
    openPareto: () => workspace.openView("pareto"),
    setWorkspace: (p: WorkspacePreset) => workspace.setPreset(p),
    splitPane: (dir: "h" | "v") => workspace.splitActive(dir),
  };

  state.refresh();
  state.fitCameraToCards(undefined, true);
}

boot();
