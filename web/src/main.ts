import "./style.css";
import { EngineClient } from "./engine/client.ts";
import { seedFullOutpost, seedLunarBase } from "./engine/lunarStarter.ts";
import { createAppState, LENSES } from "./state.ts";
import { initDaemonSync } from "./ui/daemonSync.ts";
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
        const proposalCardIds = new Set<string>();
        for (const p of state.proposalQueue.values()) {
          for (const id of p.diff.addedCards) proposalCardIds.add(id);
          for (const id of p.diff.updatedCards) proposalCardIds.add(id);
          for (const id of p.diff.removedCards) proposalCardIds.add(id);
        }
        state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        state.hitRegions = renderCanvas(state.ctx, w, h, {
          doc: state.doc,
          snap: state.snap,
          baselineSnap: state.baselineSnap,
          camera: state.camera,
          theme: state.theme,
          selectedCardIds: state.selectedCardIds,
          selectedLinkId: state.selectedLinkId,
          hoveredCardId: state.hoveredCardId,
          hoveredSubsystemTag: state.hoveredSubsystemTag,
          hoveredBundleKey: state.hoveredBundleKey,
          selectedBundleLinkIds: state.selectedBundleLinkIds,
          gateFlipRipples: state.gateFlipRipples,
          shadowPrices: state.shadowPrices,
          previewMutedCards: state.previewMutedCards,
          impact: state.impact,
          activeTag: state.activeTag,
          globalPlanes: state.globalPlanes,
          lens: LENSES[state.lensIdx],
          blinkActive: state.blinkActive,
          marquee: state.marquee,
          draftLink: state.draftLink,
          grabAxis: state.grabAxis,
          alignGuides: state.alignGuides,
          proposalCardIds,
          cardPlots: state.cardPlots,
          pieMenu: state.pieMenu,
          probe: state.probe,
          scrubLabel: state.scrubLabel,
          imageCache: state.imageCache,
          showMinimap: state.showMinimap,
        });
        hud.positionSelectionBar();
        const nowMs = performance.now();
        let hasActiveRipple = false;
        for (const [cid, r] of state.gateFlipRipples.entries()) {
          if (nowMs - r.startMs < 280) hasActiveRipple = true;
          else state.gateFlipRipples.delete(cid);
        }
        if (hasActiveRipple) state.scheduleDraw();
      });
    },
  );

  hud = initHud(state);
  const pareto = initParetoExplorer(state, hud);
  document.getElementById("btn-explore")!.onclick = () => pareto.toggle();
  initInteractions(state, hud);
  initDaemonSync(state);
  state.setTheme(state.theme, true);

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
      state.fitCameraToCards();
    },
    setZoom: (z: number, centerWorld?: { x: number; y: number }) => {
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
  state.fitCameraToCards();
}

boot();
