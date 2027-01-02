import { LENSES, makeCard, type AppState } from "../state.ts";
import { THEME_LIST, cycleTheme } from "../viewport/theme.ts";
import type { HudController } from "./hud.ts";
import { openWorkspaceView, toggleWorkspacePreset } from "./workspace.ts";

export interface ActionDef {
  id: string; label: string; shortcut?: string; keywords?: string;
  when?: (state: AppState) => boolean; run: (state: AppState, hud: HudController) => void;
}

const startBlueprintStamp = (state: AppState, bp: ReturnType<AppState["listBlueprints"]>[number]) => {
  state.activeBlueprint = bp; state.blueprintCursor = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
  state.showToast("Click canvas to stamp blueprint · Esc to cancel", 3600); state.scheduleDraw();
};
const act = (id: string, label: string, run: ActionDef["run"], opts?: Pick<ActionDef, "shortcut" | "keywords" | "when">): ActionDef => ({ id, label, run, ...opts });
const togglePanel = (id: string, onOpen: () => void) => { const p = document.getElementById(id)!; p.classList.toggle("hidden"); if (!p.classList.contains("hidden")) onOpen(); };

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

export function addFeasibleMapCard(state: AppState, hud: HudController, kind: "2d" | "3d", pos?: { x: number; y: number }): void {
  const cards = Object.values(state.doc.cards), c = state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
  const x = pos ? pos.x - 165 : cards.length ? Math.max(...cards.map((k) => k.bounds.x + k.bounds.width)) + 44 : c.x - 165, y = pos ? pos.y - 125 : cards.length ? Math.min(...cards.map((k) => k.bounds.y)) : c.y - 125;
  const vk = kind === "3d" ? { kind: "feasibleMap3D" as const, xCard: "", xSymbol: "", yCard: "", ySymbol: "", zCard: "", zSymbol: "" } : { kind: "feasibleMap2D" as const, xCard: "", xSymbol: "", yCard: "", ySymbol: "" };
  const newId = state.commit([{ op: "addCard", alias: "map_card", card: makeCard("", kind === "3d" ? "3D Feasible Volume" : "2D Feasible Map", { x, y, width: 330, height: 255 }, null, { tags: ["view"], visual: { type: "view", viewKind: vk } }) }], `Add ${kind.toUpperCase()} Feasibility Card`).aliases["map_card"];
  if (newId) { state.selectCard(newId); hud.renderHud(); }
  state.showToast(`Added ${kind.toUpperCase()} Feasibility Card`);
}

export function addSankeyCard(state: AppState, hud: HudController, pos?: { x: number; y: number }): void {
  const cards = Object.values(state.doc.cards), c = state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
  const x = pos ? pos.x - 170 : cards.length ? Math.max(...cards.map((k) => k.bounds.x + k.bounds.width)) + 48 : c.x - 170, y = pos ? pos.y - 105 : cards.length ? Math.min(...cards.map((k) => k.bounds.y)) : c.y - 105;
  const newId = state.commit([{ op: "addCard", alias: "sankey_card", card: makeCard("", "Flow & Budget Sankey", { x, y, width: 340, height: 210 }, null, { tags: ["view"], visual: { type: "view", viewKind: { kind: "blueprint2D" } } }) }], "Add Flow / Budget Sankey Card").aliases["sankey_card"];
  if (newId) { state.selectCard(newId); hud.renderHud(); }
  state.showToast("Added Flow & Budget Sankey Card");
}

export function addOutputCard(state: AppState, hud: HudController, kind: "pareto" | "tornado", pos?: { x: number; y: number }): void {
  const cards = Object.values(state.doc.cards), c = state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
  const x = pos ? pos.x - 165 : cards.length ? Math.max(...cards.map((k) => k.bounds.x + k.bounds.width)) + 44 : c.x - 165;
  const y = pos ? pos.y - 105 : cards.length ? Math.min(...cards.map((k) => k.bounds.y)) : c.y - 105;
  const vk = kind === "pareto" ? { kind: "pareto" as const, objective: null, maximize: false } : { kind: "tornado" as const, gateCard: null, gateLineIndex: null };
  const title = kind === "pareto" ? "Pareto Frontier" : "3σ Variance Tornado";
  const newId = state.commit([{ op: "addCard", alias: "out_card", card: makeCard("", title, { x, y, width: 320, height: 215 }, null, { tags: ["view"], visual: { type: "view", viewKind: vk } }) }], `Add ${title} Card`).aliases["out_card"];
  if (newId) { state.selectCard(newId); hud.renderHud(); }
  state.showToast(`Added ${title} Card`);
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
  act("toggle-compare", "Toggle Compare Cases Matrix", () => toggleWorkspacePreset("review"), { shortcut: "C", keywords: "table matrix rollup compare budget" }),
  act("explore-pareto", "Explore: Pareto Frontier", () => openWorkspaceView("pareto"), { keywords: "pareto trade frontier optimize explore" }),
  act("explore-map2d", "Explore: 2D Feasible Map", () => openWorkspaceView("map2d"), { keywords: "2d map feasible region contour envelope explore" }),
  act("explore-stress", "Explore: Adversarial Stress Test", () => openWorkspaceView("stress"), { keywords: "stress adversarial wcca n-1 spof break fault explore" }),
  act("explore-calibrate", "Explore: Calibrate to Bench", () => openWorkspaceView("calibrate"), { keywords: "calibrate bench telemetry fit residual levenberg marquardt explore" }),
  act("add-csv-card", "Add CSV Catalog Card", (s, h) => addCsvCard(s, h), { keywords: "csv table catalog lookup data sheet" }),
  act("add-map2d-card", "Add 2D Feasible Map Card", (s, h) => addFeasibleMapCard(s, h, "2d"), { keywords: "2d feasible map contour output card" }),
  act("add-map3d-card", "Add 3D Feasible Volume Card", (s, h) => addFeasibleMapCard(s, h, "3d"), { keywords: "3d feasible volume surface output card" }),
  act("add-pareto-card", "Add Pareto Frontier Card", (s, h) => addOutputCard(s, h, "pareto"), { keywords: "pareto frontier trade scatter output card" }),
  act("add-tornado-card", "Add 3σ Variance Tornado Card", (s, h) => addOutputCard(s, h, "tornado"), { keywords: "tornado variance uncertainty sensitivity output card" }),
  act("add-sankey-card", "Add Flow / Budget Sankey Card", (s, h) => addSankeyCard(s, h), { keywords: "sankey flow budget view diagram chart rollup" }),
  act("tool-ink", "Draw / Freehand Sketch on Canvas", (s, h) => { s.activeTool = "ink"; s.inkMode = true; h.renderHud(); }, { shortcut: "I", keywords: "draw sketch ink pen annotate markup freehand" }),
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
  act("stamp-blueprint", "Insert Blueprint", (s) => {
    const bps = s.listBlueprints();
    if (bps.length) startBlueprintStamp(s, bps[bps.length - 1]);
  }, { shortcut: "Shift+B", keywords: "blueprint template stamp module pattern" }),
  act("undo", "Undo Last Change", (s) => { if (s.undo()) s.refresh(); }, { shortcut: "⌘Z", when: (s) => s.engine.canUndo() }),
  act("redo", "Redo Change", (s) => { if (s.redo()) s.refresh(); }, { shortcut: "⇧⌘Z", when: (s) => s.engine.canRedo() }),
];

export function matchActions(query: string, state: AppState): ActionDef[] {
  const q = query.trim().toLowerCase();
  const bpActions = state.listBlueprints().map((bp) =>
    act(`stamp-bp-${bp.id}`, `Insert Blueprint: ${bp.name}`, (s) => startBlueprintStamp(s, bp), {
      keywords: `blueprint template stamp ${bp.name.toLowerCase()}`,
    }),
  );
  return [...ACTIONS, ...bpActions].filter((a) => {
    if (a.when && !a.when(state)) return false;
    return !q || a.label.toLowerCase().includes(q) || (a.keywords?.toLowerCase().includes(q) ?? false) || a.id.includes(q);
  });
}
