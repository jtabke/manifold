import type { Command } from "../engine/generated/index.ts";
import { activeTabOf, el, escapeHtml, makeCard, parseAssignSym, selectedCardsOf, type AppState } from "../state.ts";
import { extractFreeRhsVars } from "../viewport/mathFormat.ts";
import { playGameTone } from "../viewport/overlays.ts";
import { addFeasibleMapCard, addOutputCard, addSankeyCard } from "./actions.ts";
import type { HudController } from "./hud.ts";

export interface PhysicsBlock {
  id: string;
  name: string;
  tag: string;
  desc: string;
  lines: string[];
}

export const PHYSICS_BLOCKS: readonly PhysicsBlock[] = [
  { id: "mission", name: "Mission & Gates", tag: "mission", desc: "Requirements · actual >= target", lines: ["target = 100", "actual = 115", "ratio = actual / target", "actual >= target"] },
  { id: "source", name: "Source / Supply", tag: "source", desc: "Capacity × efficiency → P_out", lines: ["capacity = 100 ± 5 W", "eta = 0.88", "P_out = capacity * eta"] },
  { id: "balance", name: "Load & Gate", tag: "load", desc: "Demand check · P_out >= demand", lines: ["demand = 75 W", "headroom = P_out - demand", "P_out >= demand"] },
  { id: "bus", name: "Bus / Rollup Sum", tag: "bus", desc: "Multi-source sum <= budget limit", lines: ["limit = 55 lb", "total = bus_in", "total <= limit"] },
  { id: "storage", name: "Energy Storage", tag: "storage", desc: "Capacity / draw → runtime gate", lines: ["E_cap = 500 Wh", "P_draw = 120 W", "t_run = E_cap / P_draw", "t_run >= 3 hr"] },
  { id: "thermal", name: "Thermal Path", tag: "thermal", desc: "P_loss × R_th + T_amb <= T_max", lines: ["P_loss = 25 W", "R_th = 2.4 K/W", "T_amb = 25 degC", "T_j = T_amb + P_loss * R_th", "T_j <= 105 degC"] },
  { id: "structure", name: "Structural Margin", tag: "structure", desc: "Force / area <= allowable stress", lines: ["F_load = 1200 N", "area = 80 mm^2", "sigma = F_load / area", "sigma <= 25 MPa"] },
  { id: "gain", name: "Gain / Stage", tag: "stage", desc: "Coupled transfer · y = x * gain", lines: ["x = 10", "gain = 2.5", "y = x * gain"] },
];

/** Spawn a domain-agnostic physics block, auto-wiring any matching symbol from the selected upstream card. */
export function spawnPhysicsBlock(state: AppState, hud: HudController, block: PhysicsBlock, pos?: { x: number; y: number }): string | null {
  const sel = selectedCardsOf(state)[0];
  const center = state.screenToWorld(state.canvas.clientWidth * 0.5, state.canvas.clientHeight * 0.5);
  const x = pos ? pos.x - 137 : sel ? sel.bounds.x + sel.bounds.width + 56 : center.x - 135;
  const y = pos ? pos.y - 70 : sel ? sel.bounds.y : center.y - 70;
  const cmds: Command[] = [{ op: "addCard", alias: "blk", card: makeCard("", block.name, { x, y, width: 274, height: 140 }, [...block.lines], { tags: [block.tag] }) }];
  let wired = 0;
  if (sel?.model) {
    const selTab = activeTabOf(sel, state.snap.cards[sel.id]);
    const selSyms = new Set([...Object.keys(state.snap.cards[sel.id]?.symbols ?? {}), ...(selTab?.lines ?? []).map(parseAssignSym).filter((s): s is string => Boolean(s))]);
    const defined = new Set(block.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)));
    for (const frees of extractFreeRhsVars(block.lines, defined).values()) {
      for (const sym of frees) {
        if (!selSyms.has(sym)) continue;
        cmds.push({ op: "addLink", link: { id: "", kind: { type: "flow" }, muted: false, waypoints: [], from: { anchor: "symbol", cardId: sel.id, symbol: sym }, to: { anchor: "symbol", cardId: "$blk", symbol: sym } } });
        wired++;
      }
    }
  }
  const id = state.commit(cmds, `Add ${block.name}`).aliases["blk"] ?? null;
  if (id) {
    if (block.id === "bus") state.commit([{ op: "setSymbolMeta", cardId: id, symbol: "bus_in", meta: { scaleBy: "none", lock: "tunable", role: "design", busOp: "sum" } }], "Configure bus sum");
    state.expandedMathCards.add(id); state.selectCard(id); hud.renderHud();
  }
  playGameTone("pass");
  state.showToast(wired ? `Added ${block.name} (auto-wired ${wired} signal${wired > 1 ? "s" : ""})` : `Added ${block.name}`);
  return id;
}

/** Crystallize a hand-drawn sketch Card into a live physics Card while preserving Plane 1 Ink. */
export function crystallizeSketchCard(state: AppState, hud: HudController, cardId: string, block?: PhysicsBlock): void {
  const card = state.doc.cards[cardId];
  if (!card || card.model) return;
  const lines = block ? [...block.lines] : ["x = 10"];
  const name = block ? (card.name === "Sketch" ? block.name : card.name) : (card.name === "Sketch" ? "Component" : card.name);
  const nextBounds = { ...card.bounds, width: Math.max(264, card.bounds.width), height: Math.max(132, card.bounds.height) };
  state.commit([
    { op: "updateCard", cardId, patch: { name, bounds: nextBounds, model: { tabs: [{ id: "default", name: "Default", fidelity: { kind: "equations" }, lines }], activeTab: "default", symbols: {}, iterative: false } } },
    ...(block ? [{ op: "setTags" as const, cardId, tags: [block.tag] }] : []),
  ], `Crystallize ${name}`);
  state.selectCard(cardId);
  playGameTone("pass");
  if (!block) hud.openEquationFlow(cardId, "default", 0);
  else state.showToast(`Crystallized sketch → ${name} (ink preserved on Plane 1)`);
}

/** Render the Block Shelf pane body inside the split-pane workbench. */
export function renderShelfBody(body: HTMLElement, state: AppState, hud: HudController): void {
  body.className = "ws-body ws-scroll";
  body.innerHTML = "";
  const grp1 = el("div", "ws-knob-group");
  grp1.appendChild(el("div", "ws-knob-hdr", "Physics Building Blocks"));
  const grid = el("div", "ws-shelf-grid");
  for (const blk of PHYSICS_BLOCKS) {
    const btn = el("button", "ws-shelf-card");
    btn.draggable = true;
    btn.ondragstart = (e) => e.dataTransfer?.setData("application/x-manifold-block", `block:${blk.id}`);
    btn.innerHTML = `<b>${escapeHtml(blk.name)}</b><span>${escapeHtml(blk.desc)}</span>`;
    btn.onclick = () => spawnPhysicsBlock(state, hud, blk);
    grid.appendChild(btn);
  }
  grp1.appendChild(grid);
  body.appendChild(grp1);

  const grp2 = el("div", "ws-knob-group");
  grp2.appendChild(el("div", "ws-knob-hdr", "Live Solution-Space Cards"));
  const vGrid = el("div", "ws-shelf-grid");
  for (const [vid, lbl, desc, fn] of [
    ["3d", "3D Volume", "True 3-input feasible space", () => addFeasibleMapCard(state, hud, "3d")],
    ["2d", "2D Slice", "Interactive contour & walls", () => addFeasibleMapCard(state, hud, "2d")],
    ["pareto", "Pareto Frontier", "Goal-vs-Goal trade-off curve", () => addOutputCard(state, hud, "pareto")],
    ["tornado", "3σ Tornado", "Variance sensitivity bars", () => addOutputCard(state, hud, "tornado")],
    ["sankey", "Flow Sankey", "Dynamic unit-scaled flows", () => addSankeyCard(state, hud)],
  ] as const) {
    const btn = el("button", "ws-shelf-card");
    btn.draggable = true;
    btn.ondragstart = (e) => e.dataTransfer?.setData("application/x-manifold-block", `view:${vid}`);
    btn.innerHTML = `<b>${lbl}</b><span>${desc}</span>`;
    btn.onclick = fn;
    vGrid.appendChild(btn);
  }
  grp2.appendChild(vGrid);
  body.appendChild(grp2);
}
