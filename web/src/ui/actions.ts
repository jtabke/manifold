import { LENSES, type AppState } from "../state.ts";
import { THEME_LIST, cycleTheme } from "../viewport/theme.ts";
import type { HudController } from "./hud.ts";
import { openExploreDrawer } from "./paretoExplorer.ts";

export interface ActionDef {
  id: string;
  label: string;
  shortcut?: string;
  keywords?: string;
  when?: (state: AppState) => boolean;
  run: (state: AppState, hud: HudController) => void;
}

/**
 * Single declarative Action Registry shared by the `⌘K` Command Palette and Context Menus.
 */
export const ACTIONS: ActionDef[] = [
  {
    id: "fit-all",
    label: "Fit All Cards to View",
    shortcut: "F",
    keywords: "zoom frame camera center",
    run: (state) => state.fitCameraToCards(),
  },
  {
    id: "reset-zoom",
    label: "Reset Zoom to 100%",
    keywords: "camera zoom",
    run: (state, hud) => {
      state.camera.zoom = 1;
      hud.renderHud();
      state.scheduleDraw();
    },
  },
  {
    id: "toggle-outliner",
    label: "Toggle System Outliner",
    shortcut: "Alt+O",
    keywords: "tree sidebar list cards cases",
    run: (_state, hud) => {
      const rail = document.getElementById("outliner-rail")!;
      rail.classList.toggle("hidden");
      if (!rail.classList.contains("hidden")) hud.renderOutliner();
    },
  },
  {
    id: "toggle-presentation",
    label: "Toggle Review / Presentation Mode",
    shortcut: "Shift+F",
    keywords: "review presentation pdr cdr clean fullscreen hide hud",
    run: (state) => {
      const on = document.body.classList.toggle("presentation-mode");
      if (on) {
        state.closeAllPopovers();
        state.showToast("Review Mode — press Shift+F or Esc to exit", 3200);
      } else {
        state.showToast("Exited Review Mode", 1600);
      }
    },
  },
  {
    id: "toggle-compare",
    label: "Toggle Compare Cases Matrix",
    shortcut: "C",
    keywords: "table matrix rollup compare budget",
    run: (_state, hud) => {
      const drawer = document.getElementById("compare-drawer")!;
      drawer.classList.toggle("hidden");
      if (!drawer.classList.contains("hidden")) hud.renderCompareTable();
    },
  },
  {
    id: "explore-pareto",
    label: "Explore: Pareto Frontier",
    keywords: "pareto trade frontier optimize explore",
    run: () => openExploreDrawer("pareto"),
  },
  {
    id: "explore-map2d",
    label: "Explore: 2D Feasible Map",
    keywords: "2d map feasible region contour envelope explore",
    run: () => openExploreDrawer("map2d"),
  },
  {
    id: "explore-stress",
    label: "Explore: Adversarial Stress Test",
    keywords: "stress adversarial wcca n-1 spof break fault explore",
    run: () => openExploreDrawer("stress"),
  },
  {
    id: "auto-organize",
    label: "Auto-Organize Layout by Signal Flow",
    shortcut: "Shift+L",
    keywords: "layout tidy clean arrange sort align desktop subsystem",
    run: (state) => {
      state.organizeLayout();
    },
  },
  {
    id: "toggle-minimap",
    label: "Toggle Canvas Minimap",
    keywords: "overview map radar navigation",
    run: (state, hud) => {
      state.showMinimap = !state.showMinimap;
      hud.renderHud();
      state.scheduleDraw();
    },
  },
  {
    id: "cycle-theme",
    label: "Cycle Studio Theme",
    shortcut: "T",
    keywords: "appearance mode dark light slate palette color",
    run: (state, hud) => {
      state.setTheme(cycleTheme(state.theme));
      hud.renderHud();
    },
  },
  ...THEME_LIST.map((t) => ({
    id: `theme-${t.id}`,
    label: `Theme: ${t.name}`,
    keywords: `appearance color palette ${t.polarity} ${t.id}`,
    run: (state: AppState, hud: HudController) => {
      state.setTheme(t.id);
      hud.renderHud();
    },
  })),
  {
    id: "cycle-lens",
    label: "Cycle Viewport Shading Lens",
    shortcut: "Z",
    keywords: "schematic margin provenance time",
    run: (state, hud) => {
      state.lensIdx = (state.lensIdx + 1) % LENSES.length;
      hud.renderHud();
      state.scheduleDraw();
    },
  },
  {
    id: "toggle-plot",
    label: "Toggle Sweep Plot on Selected Card",
    shortcut: "P",
    keywords: "chart graph curve trade",
    when: (state) => state.selectedCardIds.size === 1,
    run: (state) => {
      const id = Array.from(state.selectedCardIds)[0];
      if (!id) return;
      if (state.plotEnabledCards.has(id)) state.plotEnabledCards.delete(id);
      else state.plotEnabledCards.add(id);
      state.recomputeCardPlots();
      state.scheduleDraw();
    },
  },
  {
    id: "duplicate-selected",
    label: "Duplicate Selected Card(s)",
    shortcut: "⌘D",
    keywords: "copy clone",
    when: (state) => state.selectedCardIds.size > 0,
    run: (_state, hud) => hud.duplicateSelectedCards(),
  },
  {
    id: "undo",
    label: "Undo Last Change",
    shortcut: "⌘Z",
    when: (state) => state.engine.canUndo(),
    run: (state) => {
      if (state.undo()) state.refresh();
    },
  },
  {
    id: "redo",
    label: "Redo Change",
    shortcut: "⇧⌘Z",
    when: (state) => state.engine.canRedo(),
    run: (state) => {
      if (state.redo()) state.refresh();
    },
  },
];

export function matchActions(query: string, state: AppState): ActionDef[] {
  const q = query.trim().toLowerCase();
  return ACTIONS.filter((a) => {
    if (a.when && !a.when(state)) return false;
    if (!q) return true;
    return (
      a.label.toLowerCase().includes(q) ||
      (a.keywords?.toLowerCase().includes(q) ?? false) ||
      a.id.includes(q)
    );
  });
}
