import { LENSES, makeCard, type AppState } from "../state.ts";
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

/** Single declarative Action Registry shared by the `⌘K` Command Palette and Context Menus. */
const startBlueprintStamp = (state: AppState, bp: ReturnType<AppState["listBlueprints"]>[number]) => {
  state.activeBlueprint = bp;
  state.blueprintCursor = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
  state.showToast("Click canvas to stamp blueprint · Esc to cancel", 3600);
  state.scheduleDraw();
};

const act = (
  id: string,
  label: string,
  run: ActionDef["run"],
  opts?: Pick<ActionDef, "shortcut" | "keywords" | "when">,
): ActionDef => ({ id, label, run, ...opts });

const togglePanel = (id: string, onOpen: () => void) => {
  const panel = document.getElementById(id)!;
  panel.classList.toggle("hidden");
  if (!panel.classList.contains("hidden")) onOpen();
};

export function runPluginCard(state: AppState, cardId: string): void {
  if (state.daemonBridge) void state.daemonBridge.runPluginCard(cardId);
  else state.showToast("Connect to manifoldd (--plugins) to execute out-of-process compute plugins");
}

export function addCsvCard(state: AppState, hud: HudController, pos?: { x: number; y: number }): void {
  const c = pos ?? state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
  const starterCsv = "item,val,rate\nA,1.0,10\nB,1.5,15\n";
  const hash = state.engine.putAsset(new TextEncoder().encode(starterCsv), "text/csv", "Catalog.csv");
  const res = state.commit([
    { op: "addCard", alias: "csv_card", card: makeCard("", "Catalog", { x: c.x - 130, y: c.y - 60, width: 260 }, ["x = lookup(\"Catalog\", \"A\", \"val\")"], { tags: ["data"] }) },
    { op: "setCardData", cardId: "$csv_card", data: { asset: hash, columns: [{ name: "item", unit: null }, { name: "val", unit: null }, { name: "rate", unit: null }], inlineCsv: starterCsv, keyColumn: "item" } },
  ], "Add CSV Catalog Card");
  const newId = res.aliases["csv_card"];
  if (newId) { state.selectCard(newId); hud.openCsvEditor(newId); }
}

export function addSankeyCard(state: AppState, hud: HudController, pos?: { x: number; y: number }): void {
  let x: number, y: number;
  if (pos) { x = pos.x - 170; y = pos.y - 105; }
  else {
    const cards = Object.values(state.doc.cards);
    if (cards.length > 0) {
      x = Math.max(...cards.map((c) => c.bounds.x + c.bounds.width)) + 48;
      y = Math.min(...cards.map((c) => c.bounds.y));
    } else {
      const c = state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
      x = c.x - 170; y = c.y - 105;
    }
  }
  const res = state.commit([{
    op: "addCard", alias: "sankey_card",
    card: makeCard("", "Flow & Budget Sankey", { x, y, width: 340, height: 210 }, null, {
      tags: ["view"], visual: { type: "view", viewKind: { kind: "blueprint2D" } },
    }),
  }], "Add Flow / Budget Sankey Card");
  const newId = res.aliases["sankey_card"];
  if (newId) { state.selectCard(newId); hud.renderHud(); }
  state.showToast("Added Flow & Budget Sankey Card");
}

export const ACTIONS: ActionDef[] = [
  act("fit-all", "Fit All Cards to View", (s) => s.fitCameraToCards(), { shortcut: "F", keywords: "zoom frame camera center" }),
  act("reset-zoom", "Reset Zoom to 100%", (s, h) => { s.camera.zoom = 1; h.renderHud(); s.scheduleDraw(); }, { keywords: "camera zoom" }),
  act("toggle-outliner", "Toggle System Outliner", (_s, h) => togglePanel("outliner-rail", h.renderOutliner), { shortcut: "Alt+O", keywords: "tree sidebar list cards cases" }),
  act("toggle-presentation", "Toggle Review / Presentation Mode", (s) => {
    const on = document.body.classList.toggle("presentation-mode");
    if (on) s.closeAllPopovers();
    s.showToast(on ? "Review Mode — press Shift+F or Esc to exit" : "Exited Review Mode", on ? 3200 : 1600);
  }, { shortcut: "Shift+F", keywords: "review presentation pdr cdr clean fullscreen hide hud" }),
  act("toggle-compare", "Toggle Compare Cases Matrix", (_s, h) => togglePanel("compare-drawer", h.renderCompareTable), { shortcut: "C", keywords: "table matrix rollup compare budget" }),
  act("explore-pareto", "Explore: Pareto Frontier", () => openExploreDrawer("pareto"), { keywords: "pareto trade frontier optimize explore" }),
  act("explore-map2d", "Explore: 2D Feasible Map", () => openExploreDrawer("map2d"), { keywords: "2d map feasible region contour envelope explore" }),
  act("explore-stress", "Explore: Adversarial Stress Test", () => openExploreDrawer("stress"), { keywords: "stress adversarial wcca n-1 spof break fault explore" }),
  act("explore-calibrate", "Explore: Calibrate to Bench", () => openExploreDrawer("calibrate"), { keywords: "calibrate bench telemetry fit residual levenberg marquardt explore" }),
  act("add-csv-card", "Add CSV Catalog Card", (s, h) => addCsvCard(s, h), { keywords: "csv table catalog lookup data sheet" }),
  act("add-sankey-card", "Add Flow / Budget Sankey Card", (s, h) => addSankeyCard(s, h), { keywords: "sankey flow budget view diagram chart rollup" }),
  act("auto-organize", "Auto-Organize Layout by Signal Flow", (s) => s.organizeLayout(), { shortcut: "Shift+L", keywords: "layout tidy clean arrange sort align desktop subsystem" }),
  act("toggle-minimap", "Toggle Canvas Minimap", (s, h) => { s.showMinimap = !s.showMinimap; h.renderHud(); s.scheduleDraw(); }, { keywords: "overview map radar navigation" }),
  act("cycle-theme", "Cycle Studio Theme", (s, h) => { s.setTheme(cycleTheme(s.theme)); h.renderHud(); }, { shortcut: "T", keywords: "appearance mode dark light slate palette color" }),
  ...THEME_LIST.map((t) =>
    act(`theme-${t.id}`, `Theme: ${t.name}`, (s, h) => { s.setTheme(t.id); h.renderHud(); }, { keywords: `appearance color palette ${t.polarity} ${t.id}` }),
  ),
  act("cycle-lens", "Cycle Viewport Shading Lens", (s, h) => { s.lensIdx = (s.lensIdx + 1) % LENSES.length; h.renderHud(); s.scheduleDraw(); }, { shortcut: "Z", keywords: "schematic margin provenance time" }),
  act("toggle-plot", "Toggle Sweep Plot on Selected Card", (s) => {
    const id = Array.from(s.selectedCardIds)[0];
    if (id) s.toggleCardPlot(id);
  }, { shortcut: "P", keywords: "chart graph curve trade", when: (s) => s.selectedCardIds.size === 1 }),
  act("duplicate-selected", "Duplicate Selected Card(s)", (_s, h) => h.duplicateSelectedCards(), { shortcut: "⌘D", keywords: "copy clone", when: (s) => s.selectedCardIds.size > 0 }),
  act("stamp-blueprint", "Stamp Blueprint", (s) => {
    const bps = s.listBlueprints();
    if (bps.length) startBlueprintStamp(s, bps[bps.length - 1]);
  }, { shortcut: "Shift+B", keywords: "blueprint template stamp module pattern" }),
  act("undo", "Undo Last Change", (s) => { if (s.undo()) s.refresh(); }, { shortcut: "⌘Z", when: (s) => s.engine.canUndo() }),
  act("redo", "Redo Change", (s) => { if (s.redo()) s.refresh(); }, { shortcut: "⇧⌘Z", when: (s) => s.engine.canRedo() }),
];

export function matchActions(query: string, state: AppState): ActionDef[] {
  const q = query.trim().toLowerCase();
  const bpActions = state.listBlueprints().map((bp) =>
    act(`stamp-bp-${bp.id}`, `Stamp Blueprint: ${bp.name}`, (s) => startBlueprintStamp(s, bp), {
      keywords: `blueprint template stamp ${bp.name.toLowerCase()}`,
    }),
  );
  return [...ACTIONS, ...bpActions].filter((a) => {
    if (a.when && !a.when(state)) return false;
    return !q || a.label.toLowerCase().includes(q) || (a.keywords?.toLowerCase().includes(q) ?? false) || a.id.includes(q);
  });
}
