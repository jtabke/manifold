import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "./style.css";
import { EngineClient } from "./engine/client.ts";
import type { Point2D, Rect } from "./engine/generated/index.ts";
import { seedFullOutpost, seedLunarBase } from "./engine/lunarStarter.ts";
import { createAppState, LENSES, restoreAutosaveIfPresent } from "./state.ts";
import { initDaemonSync, rebaseCurrentProposal } from "./ui/daemonSync.ts";
import { initHud, type HudController } from "./ui/hud.ts";
import { initParetoExplorer } from "./ui/paretoExplorer.ts";
import { initInteractions } from "./viewport/interactions.ts";
import { renderCanvas } from "./viewport/renderer.ts";

async function boot(): Promise<void> {
  const engine = await EngineClient.create("lunar-south-pole");
  seedLunarBase(engine);

  const canvas = document.getElementById("canvas") as HTMLCanvasElement;
  const toastEl = document.getElementById("toast")!;
  const btnZoom = document.getElementById("btn-zoom") as HTMLButtonElement;
  const compareDrawer = document.getElementById("compare-drawer")!;
  const popovers = [
    document.getElementById("file-menu")!,
    document.getElementById("context-menu")!,
    document.getElementById("case-popover")!,
    document.getElementById("tag-popover")!,
    document.getElementById("trust-popover")!,
    document.getElementById("gates-popover")!,
    document.getElementById("pareto-popover")!,
    document.getElementById("help-popover")!,
    document.getElementById("spawn-palette")!,
  ];

  let hud!: HudController;
  let rafPending = false;

  const state = createAppState(
    engine,
    canvas,
    popovers,
    toastEl,
    btnZoom,
    (caseOverride?: string[]) => {
      const prevSnap = state.snap;
      state.doc = state.engine.document();
      state.snap = state.engine.evaluateActive(caseOverride);
      const now = performance.now();
      if (
        prevSnap &&
        state.baselineSnap === null &&
        !state.blinkActive &&
        !state.backSolvePreview &&
        prevSnap.activeCases.join(",") !== state.snap.activeCases.join(",")
      ) {
        state.baselineSnap = prevSnap;
        state.deltaFadeUntil = now + 800;
      }
      for (const [cid, nextCe] of Object.entries(state.snap.cards)) {
        const prevCe = prevSnap?.cards[cid];
        if (!prevCe || nextCe.gates.length === 0) continue;
        const prevFail = prevCe.gates.some((g) => !g.pass);
        const nextFail = nextCe.gates.some((g) => !g.pass);
        if (prevFail !== nextFail) {
          state.gateFlipRipples.set(cid, { startMs: now, pass: !nextFail });
        }
      }
      if (state.selectedCardIds.size === 1) {
        const [onlyId] = state.selectedCardIds;
        state.impact = state.doc.cards[onlyId] ? state.engine.impactGraph(onlyId) : null;
      } else {
        state.impact = null;
      }
      state.syncMediaImages();
      state.syncViewCards();
      state.recomputeCardPlots();
      hud.renderHud();
      if (!compareDrawer.classList.contains("hidden")) hud.renderCompareTable();
      state.scheduleDraw();
    },
    () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const nowMs = performance.now();
        let hasActiveCameraAnim = false;
        if (state.cameraAnim) {
          const anim = state.cameraAnim;
          const t = anim.durationMs > 0 ? Math.min(1, Math.max(0, (nowMs - anim.startMs) / anim.durationMs)) : 1;
          if (t >= 1) {
            state.camera = { ...anim.to };
            state.cameraAnim = null;
            btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;
          } else {
            const ease = 1 - Math.pow(1 - t, 3);
            state.camera = {
              x: anim.from.x + (anim.to.x - anim.from.x) * ease,
              y: anim.from.y + (anim.to.y - anim.from.y) * ease,
              zoom: anim.from.zoom + (anim.to.zoom - anim.from.zoom) * ease,
            };
            hasActiveCameraAnim = true;
          }
        }
        let deltaAlpha = 0;
        let hasActiveDeltaFade = false;
        if (state.baselineSnap !== null) {
          if (state.deltaFadeUntil > 0) {
            const rem = state.deltaFadeUntil - nowMs;
            if (rem <= 0) {
              state.baselineSnap = null;
              state.deltaFadeUntil = 0;
            } else {
              deltaAlpha = Math.max(0, Math.min(1, rem / 800));
              hasActiveDeltaFade = true;
            }
          } else {
            deltaAlpha = 1;
          }
        }
        const proposalCardIds = new Set<string>();
        const proposalGhostRects: Rect[] = [];
        const proposalGhostLinks: Array<{ from: Point2D; to: Point2D }> = [];
        for (const p of state.proposalQueue.values()) {
          for (const id of p.diff.addedCards) proposalCardIds.add(id);
          for (const id of p.diff.updatedCards) proposalCardIds.add(id);
          for (const id of p.diff.removedCards) proposalCardIds.add(id);
          if (state.proposalPreviewActive) {
            const ghostByKey = new Map<string, Rect>();
            for (const cmd of p.batch.commands) {
              if (cmd.op === "addCard" && !state.doc.cards[cmd.card.id]) {
                proposalGhostRects.push(cmd.card.bounds);
                if (cmd.alias) ghostByKey.set(`$${cmd.alias}`, cmd.card.bounds);
                if (cmd.card.id) ghostByKey.set(cmd.card.id, cmd.card.bounds);
              }
            }
            const resolveRect = (id: string): Rect | undefined => ghostByKey.get(id) ?? state.doc.cards[id]?.bounds;
            for (const cmd of p.batch.commands) {
              if (cmd.op === "addLink") {
                const f = resolveRect(cmd.link.from.cardId), t = resolveRect(cmd.link.to.cardId);
                if (f && t) {
                  proposalGhostLinks.push({
                    from: { x: f.x + f.width, y: f.y + f.height * 0.5 },
                    to: { x: t.x, y: t.y + t.height * 0.5 },
                  });
                }
              }
            }
          }
        }
        state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        state.hitRegions = renderCanvas(state.ctx, w, h, {
          ...state,
          deltaAlpha,
          nowMs,
          lens: LENSES[state.lensIdx],
          proposalGhostRects,
          proposalGhostLinks,
          proposalCardIds,
        });
        hud.positionSelectionBar();
        let hasActiveRipple = false;
        for (const [cid, r] of state.gateFlipRipples.entries()) {
          if (nowMs - r.startMs < 280) hasActiveRipple = true;
          else state.gateFlipRipples.delete(cid);
        }
        const hasActiveFlowPulse =
          Object.keys(state.doc.links).length > 0 &&
          (state.hoveredCardId !== null ||
            state.scrubLabel !== null ||
            state.baselineSnap !== null ||
            state.draftLink !== null ||
            nowMs - state.selectionChangedAt < 1800);
        if (hasActiveCameraAnim || hasActiveRipple || hasActiveDeltaFade || hasActiveFlowPulse) state.scheduleDraw();
      });
    },
  );

  hud = initHud(state);
  const pareto = initParetoExplorer(state, hud);
  document.getElementById("btn-explore")!.onclick = () => pareto.toggle();
  document.getElementById("status-errors")!.onclick = () => hud.jumpToFirstError();
  initInteractions(state, hud);
  const hasDaemon = new URLSearchParams(window.location.search).has("daemon");
  if (hasDaemon) initDaemonSync(state);
  else if (restoreAutosaveIfPresent(state)) state.showToast("Restored autosaved workspace");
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
    getEngine: () => state.engine,
    get engine() {
      return state.engine;
    },
    refreshFromEngine: () => state.refresh(),
    setTheme: (id: typeof state.theme) => {
      state.setTheme(id, true);
      hud.renderHud();
    },
    getTheme: () => state.theme,
    loadOutpost: async () => {
      state.engine = await EngineClient.create("lunar-outpost-22");
      seedFullOutpost(state.engine);
      state.selectedCardIds.clear();
      state.cachedCaseStatusRev = -1;
      state.refresh();
      state.fitCameraToCards(undefined, true);
    },
    setZoom: (z: number, centerWorld?: { x: number; y: number }) => {
      state.cancelCameraAnim();
      state.camera.zoom = z;
      if (centerWorld) {
        state.camera.x = canvas.clientWidth / 2 - centerWorld.x * z;
        state.camera.y = canvas.clientHeight / 2 - centerWorld.y * z;
      }
      hud.renderHud();
      state.scheduleDraw();
    },
    organize: (ids?: string[]) => state.organizeLayout(ids),
    openPareto: () => pareto.open(),
    previewPareto: (idx: number) => pareto.previewIndex(idx),
  };

  state.refresh();
  state.fitCameraToCards(undefined, true);
}

boot();
