import type { BoundVerifyResult, CalibrateResult, CalibrateTarget, ConstraintAuditResult, DecisionReversal, Document, FeasibleMap2DResult, FeasibleMap3DResult, ParetoResult, TornadoResult } from "../engine/generated/index.ts";
import { activeCaseStack, activeTabOf, convertValueToUnit, downloadBlob, el, escapeHtml, makeCase, parseAssignSym, uniqueCaseId, type AppState } from "../state.ts";
import { clamp, fmtDisplayValUnit, fmtValUnit, LITERAL_SCRUB_RE, parseQtyText, parseScrubLiteral, patchAssignmentLine } from "../viewport/mathFormat.ts";
import { playGameTone } from "../viewport/overlays.ts";
import { renderCanvas, type Camera, type RenderState } from "../viewport/renderer.ts";
import { getTheme, subsystemAccent } from "../viewport/theme.ts";
import { MAP2D_PAD, drawMap2DCanvas, drawMap2DCrosshair, drawMap2DProposal, drawMap3DVolume, drawParetoViewCard, drawTornadoViewCard, map2DOverlay, pickMap3DVoxel } from "../viewport/viewCards.ts";
import type { HudController } from "./hud.ts";
import { ICON_CLOSE, ICON_HELP, ICON_LOCK, ICON_SPLIT_H, ICON_SPLIT_V } from "./icons.ts";
import { renderShelfBody } from "./shelf.ts";

export type PaneView = "canvas" | "budget" | "shelf" | "knobs" | "map3d" | "map2d" | "pareto" | "tornado" | "stress" | "audit" | "compare" | "calibrate";
export type WorkspacePreset = "canvas" | "trade" | "stress" | "review";
export interface PaneNode {
  kind: "pane"; id: string; view: PaneView;
  camera?: Camera; visualMode?: boolean; lensIdx?: number; yaw?: number; pitch?: number; axisOffset?: number;
}
export interface SplitNode { kind: "split"; id: string; dir: "h" | "v"; ratio: number; a: LayoutNode; b: LayoutNode; }
export type LayoutNode = PaneNode | SplitNode;
export interface WorkspaceController {
  setPreset: (preset: WorkspacePreset) => void;
  togglePreset: (preset: WorkspacePreset) => void;
  openView: (view: PaneView) => void;
  splitActive: (dir: "h" | "v", view?: PaneView) => void;
  sync: () => void;
  drawSecondaryCanvases: (baseRender: Omit<RenderState, "camera" | "visualMode" | "lens">) => void;
  getPreset: () => WorkspacePreset;
}

let activeWorkspace: WorkspaceController | null = null;
let benchLoader: ((targets: CalibrateTarget[], autoFit?: boolean) => void) | null = null;
export const openWorkspaceView = (view: PaneView): void => { activeWorkspace?.openView(view); };
export const setWorkspacePreset = (preset: WorkspacePreset): void => { activeWorkspace?.setPreset(preset); };
export const toggleWorkspacePreset = (preset: WorkspacePreset): void => { activeWorkspace?.togglePreset(preset); };
export const loadBenchTargets = (targets: CalibrateTarget[], autoFit = true): void => { benchLoader?.(targets, autoFit); };

export function parseBenchCsv(text: string, doc: Document): CalibrateTarget[] | null {
  const splitRow = (line: string) => { const cols: string[] = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === "," && !q) { cols.push(cur.trim()); cur = ""; } else cur += ch; } return [...cols, cur.trim()]; };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length < 2) return null;
  const hdr = splitRow(lines[0]).map((h) => h.toLowerCase());
  const measIdx = hdr.indexOf("measured"), cardIdx = hdr.indexOf("card"), symIdx = hdr.indexOf("symbol"), targetIdx = hdr.indexOf("target"), unitIdx = hdr.indexOf("unit");
  const hasCardSym = cardIdx >= 0 && symIdx >= 0 && measIdx >= 0;
  if (!hasCardSym && !(targetIdx >= 0 && measIdx >= 0)) return null;
  const byName = new Map(Object.values(doc.cards).map((c) => [c.name.trim().toLowerCase(), c.id])), targets: CalibrateTarget[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]); let rawCard = "", symbol = "";
    if (hasCardSym) { rawCard = cols[cardIdx] ?? ""; symbol = (cols[symIdx] ?? "").trim(); }
    else { const raw = (cols[targetIdx] ?? "").trim(), dot = raw.lastIndexOf("."); if (dot <= 0 || dot >= raw.length - 1) continue; rawCard = raw.slice(0, dot); symbol = raw.slice(dot + 1).trim(); }
    const k = rawCard.trim(), cardId = k ? (doc.cards[k] ? k : byName.get(k.toLowerCase()) ?? null) : null, measRaw = (cols[measIdx] ?? "").trim();
    if (!cardId || !symbol || !measRaw) continue;
    const unitRaw = unitIdx >= 0 ? (cols[unitIdx] ?? "").trim() : "";
    targets.push({ cardId, symbol, measured: unitRaw && /^[+-]?[\d.]+(?:e[+-]?\d+)?$/i.test(measRaw) ? `${measRaw} ${unitRaw}` : measRaw, operatingOverrides: {} });
  }
  return targets.length > 0 ? targets : null;
}

const VIEW_LABELS: ReadonlyArray<[PaneView, string]> = [
  ["canvas", "Canvas"], ["budget", "Budget Sizing"], ["shelf", "Block Shelf"], ["knobs", "Knob Deck"],
  ["map2d", "2D Slice"], ["pareto", "Pareto"], ["map3d", "3D Volume"], ["tornado", "3σ Tornado"],
  ["stress", "Stress Lab"], ["audit", "Audit · Who Says?"], ["compare", "Compare"], ["calibrate", "Calibrate"],
];
const VIEW_HELP: Record<PaneView, string> = {
  canvas: "Infinite spatial whiteboard. Sketch the problem with I (Pen, Shapes, Text), map subsystems, scrub faders, switch to All Concepts for side-by-side artboards, or split for independent Visual/Math cameras.",
  budget: "Proportional physical sizing breakdown across subsystems (labeled by active technology tab) and competing Concepts. Click Metric ↻ to cycle shared dimensions.",
  shelf: "Click or drag any domain-agnostic physics block or live solution-space card onto the canvas. Matching symbols auto-wire automatically.",
  knobs: "Live fader bank of every unlocked input parameter grouped by subsystem. Red/green ribbons show 1D feasible ranges. Click ↓/↑ to set Minimize/Maximize preference, or lock to mark Sacred.",
  map3d: "True 3-input (X, Y, Z) feasible design volume. Drag to orbit, click any green/amber voxel to snap parameters there, or click Axes ↻ to switch inputs.",
  map2d: "Interactive 2D feasibility contour slice with 0% constraint walls. Drag anywhere on the map to morph the system live at 60fps, or click Axes ↻ to cycle axes.",
  pareto: "Goal-vs-Goal trade-off frontier. Glide across the curve or drag the scrubber to morph the workspace live, then click Stamp Case to freeze any trade-off.",
  tornado: "3σ variance sensitivity breakdown showing which uncertain (±) inputs drive the largest margin swing on your tightest requirement gate.",
  stress: "Adversarial fault-injection & formal proof console. Click Prove Bounds for guaranteed affine enclosures & JSON certificates, hover corners to preview damage, or click Harden to back-solve.",
  audit: "Who Says? constraint & assumption audit. Inspect gate coverage, recommended questions, break-even decision reversals, and 1-click counterfactual gate relaxations.",
  compare: "Side-by-side matrix comparing gate margins and dynamic system rollups across all active Cases and contingencies. Click any Case header to switch.",
  calibrate: "Levenberg-Marquardt bench calibration. Add measured bench values or drop a CSV to fit unlocked model parameters and inspect residuals.",
};
let nextId = 1;
const uid = (p: string) => `${p}-${nextId++}`;
const mkPane = (view: PaneView, extra?: Partial<PaneNode>): PaneNode => ({ kind: "pane", id: uid("p"), view, ...extra });
const mkSplit = (dir: "h" | "v", ratio: number, a: LayoutNode, b: LayoutNode): SplitNode => ({ kind: "split", id: uid("s"), dir, ratio, a, b });

const PRESETS: Record<WorkspacePreset, () => LayoutNode> = {
  canvas: () => mkPane("canvas"),
  trade: () => mkSplit("h", 0.68, mkPane("canvas"), mkSplit("v", 0.44, mkPane("budget"), mkPane("pareto"))),
  stress: () => mkSplit("h", 0.68, mkPane("canvas", { lensIdx: 1 }), mkSplit("v", 0.56, mkPane("stress"), mkPane("tornado"))),
  review: () => mkSplit("v", 0.64, mkPane("canvas"), mkPane("compare")),
};

function countPanes(n: LayoutNode): number { return n.kind === "pane" ? 1 : countPanes(n.a) + countPanes(n.b); }
function firstPane(n: LayoutNode): PaneNode { return n.kind === "pane" ? n : firstPane(n.a); }
function splitNodeById(n: LayoutNode, id: string, dir: "h" | "v", newView?: PaneView): LayoutNode {
  if (n.kind === "pane") {
    if (n.id !== id) return n;
    const clone: PaneNode = mkPane(newView ?? n.view, n.view === "canvas" && (!newView || newView === "canvas")
      ? { camera: n.camera ? { ...n.camera } : undefined, visualMode: n.visualMode === undefined ? false : !n.visualMode, lensIdx: n.lensIdx ?? 0 } : undefined);
    return mkSplit(dir, 0.5, n, clone);
  }
  return { ...n, a: splitNodeById(n.a, id, dir, newView), b: splitNodeById(n.b, id, dir, newView) };
}
function removeNodeById(n: LayoutNode, id: string): LayoutNode | null {
  if (n.kind === "pane") return n.id === id ? null : n;
  const a = removeNodeById(n.a, id), b = removeNodeById(n.b, id);
  if (!a) return b; if (!b) return a; return { ...n, a, b };
}

const WS_STORAGE_KEY = "manifold.ws.v1";
export function initWorkspace(state: AppState, hud: HudController): WorkspaceController {
  const rootEl = document.getElementById("workspace-root")!;
  const btnSplit = document.getElementById("btn-ws-split") as HTMLButtonElement | null;
  let activePreset: WorkspacePreset = "canvas";
  let tree: LayoutNode = PRESETS.canvas();
  try {
    const saved = JSON.parse(localStorage.getItem(WS_STORAGE_KEY) || "null");
    if (saved && saved.preset in PRESETS && saved.tree?.kind) { activePreset = saved.preset; tree = saved.tree; }
  } catch { /* ignore */ }
  const saveWs = () => { try { localStorage.setItem(WS_STORAGE_KEY, JSON.stringify({ preset: activePreset, tree })); } catch { /* ignore */ } };
  let secondaryCanvases: Array<{ node: PaneNode; canvas: HTMLCanvasElement }> = [];
  let visualPaneDrawers: Array<() => void> = [];
  let lastSyncedSnap: AppState["snap"] | null = null;
  let cachedRev = -1, cachedCases = "";
  let map2dCache: FeasibleMap2DResult | null = null, map3dCache: FeasibleMap3DResult | null = null;
  let paretoCache: ParetoResult | null = null, tornadoCache: TornadoResult | null = null, boundCache: BoundVerifyResult | null = null, auditCache: ConstraintAuditResult | null = null;
  let calTargets: CalibrateTarget[] = [], calResult: CalibrateResult | null = null;
  const paneMapCursors = new Map<string, { x: number; y: number }>();

  const liveAxisVal = (cid: string, sym: string, unit: string, fallback: number): number | null => {
    if (!state.baselineSnap) return null;
    const fmt = state.snap.cards[cid]?.symbols[sym]?.formatted, parsed = fmt ? parseQtyText(fmt) : null;
    return parsed ? convertValueToUnit(state, parsed.num, parsed.unit || "1", unit || "1", cid, sym, 6) : fallback;
  };
  const proposalAxisVal = (cid: string, sym: string, unit: string, fallback: number): number | null => {
    const live = liveAxisVal(cid, sym, unit, fallback);
    if (live !== null) return live;
    if (!state.proposalQueue.size) return null;
    const props = Array.from(state.proposalQueue.values()), p = props[Math.min(state.proposalIndex, props.length - 1)];
    try { const fmt = state.engine.previewBatch(p.batch).cards[cid]?.symbols[sym]?.formatted, parsed = fmt ? parseQtyText(fmt) : null; return parsed ? convertValueToUnit(state, parsed.num, parsed.unit || "1", unit || "1", cid, sym, 6) : fallback; } catch { return null; }
  };
  const commitAxes = (pairs: ReadonlyArray<[string, string, number]>, label: string) => {
    const cmds = pairs.flatMap(([cid, sym, val]) => {
      const tab = activeTabOf(state.doc.cards[cid], state.snap.cards[cid]), idx = tab?.lines.findIndex((l) => parseAssignSym(l) === sym) ?? -1;
      const patched = tab && idx >= 0 ? patchAssignmentLine(tab.lines[idx], Number(val.toPrecision(4))) : null;
      if (!tab || !patched) return []; const next = [...tab.lines]; next[idx] = patched; return [{ op: "patchTabLines" as const, cardId: cid, tabId: tab.id, lines: next }];
    });
    if (cmds.length) state.commit(cmds, label); else state.refresh();
  };

  const ensureCaches = () => { const rev = state.engine.revision(), ck = (activeCaseStack(state) ?? []).join(","); if (rev === cachedRev && ck === cachedCases) return; cachedRev = rev; cachedCases = ck; map2dCache = null; map3dCache = null; paretoCache = null; tornadoCache = null; boundCache = null; auditCache = null; };
  const getMap2D = (off = 0): FeasibleMap2DResult => { ensureCaches(); if (!map2dCache) map2dCache = state.engine.feasibleMap2D({ resolution: 21, caseIds: activeCaseStack(state) }); if (off <= 0 || map2dCache.availableKnobs.length < 3) return map2dCache; const ks = map2dCache.availableKnobs, kx = ks[off % ks.length], ky = ks[(off + 1) % ks.length]; return state.engine.feasibleMap2D({ xCardId: kx.cardId, xSymbol: kx.symbol, yCardId: ky.cardId, ySymbol: ky.symbol, resolution: 21, caseIds: activeCaseStack(state) }); };
  const getMap3D = (off = 0): FeasibleMap3DResult => { ensureCaches(); if (!map3dCache) map3dCache = state.engine.feasibleMap3D({ resolution: 9, caseIds: activeCaseStack(state) }); if (off <= 0 || map3dCache.availableKnobs.length < 4) return map3dCache; const ks = map3dCache.availableKnobs, kx = ks[off % ks.length], ky = ks[(off + 1) % ks.length], kz = ks[(off + 2) % ks.length]; return state.engine.feasibleMap3D({ xCardId: kx.cardId, xSymbol: kx.symbol, yCardId: ky.cardId, ySymbol: ky.symbol, zCardId: kz.cardId, zSymbol: kz.symbol, resolution: 9, caseIds: activeCaseStack(state) }); };
  const getPareto = (): ParetoResult => { ensureCaches(); return paretoCache ??= state.engine.paretoExplore(activeCaseStack(state)); };
  const getTornado = (): TornadoResult => { ensureCaches(); return tornadoCache ??= state.engine.varianceTornado({ caseIds: activeCaseStack(state) }); };
  const getAudit = (): ConstraintAuditResult => { ensureCaches(); return auditCache ??= state.engine.auditConstraints({ caseIds: activeCaseStack(state) }); };

  function renderKnobsBody(body: HTMLElement): void {
    body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const rollups = state.engine.compareCases(activeCaseStack(state)).rows.filter((r) => r.kind === "rollup").slice(0, 3);
    const budgetStrip = el("div", "ws-budget-strip");
    const gateOk = state.snap.passingGates >= state.snap.totalGates;
    budgetStrip.innerHTML = `<div class="ws-budget-pill ${gateOk ? "pass" : "fail"}"><span>Gates</span><b>${state.snap.passingGates}/${state.snap.totalGates}</b></div>${rollups.map((r) => `<div class="ws-budget-pill"><span>${escapeHtml(r.label.replace(/^Total\s+/i, ""))}</span><b>${escapeHtml(r.cells[0]?.formatted ?? "—")}</b></div>`).join("")}`;
    body.appendChild(budgetStrip);

    // Multi-objective Goals bar + 1-click Optimize button
    const goals: Array<{ cardId: string; sym: string; dir: "minimize" | "maximize" }> = [];
    for (const c of Object.values(state.doc.cards)) for (const [sym, m] of Object.entries(c.model?.symbols ?? {})) if (m.optimize) goals.push({ cardId: c.id, sym, dir: m.optimize });
    const goalBar = el("div", "ws-goals-bar");
    const goalPills = el("div", "ws-goals-pills");
    if (goals.length) for (const g of goals) {
      const pill = el("button", "ws-goal-chip", `${g.dir === "maximize" ? "↑" : "↓"} ${g.sym}`);
      pill.title = "Click to flip direction · Shift+Click to clear";
      pill.onclick = (e) => { const m = state.doc.cards[g.cardId]?.model?.symbols[g.sym] ?? { scaleBy: "none" as const, lock: "tunable" as const, role: "design" as const }; state.commit([{ op: "setSymbolMeta", cardId: g.cardId, symbol: g.sym, meta: { ...m, optimize: e.shiftKey ? null : g.dir === "minimize" ? "maximize" : "minimize" } }], `Update goal ${g.sym}`); };
      goalPills.appendChild(pill);
    } else goalPills.innerHTML = `<span class="ws-goal-hint">Tag ↓/↑ goals on any knob or output</span>`;
    const btnOpt = el("button", "hud-btn primary-btn", "Stamp Knee");
    btnOpt.title = "Stage the balanced Pareto trade-off knee across your tagged ↓/↑ goals as a Proposed Case";
    btnOpt.onclick = () => {
      const p = state.engine.paretoExplore(activeCaseStack(state));
      const feas = p.frontier.filter((c) => c.passingGates === c.totalGates);
      const best = feas.find((c) => c.archetype === "Balanced Knee") ?? feas[Math.floor(feas.length / 2)] ?? p.frontier[0];
      if (!best) { state.showToast("No feasible trade-off candidate found"); return; }
      const id = uniqueCaseId(state.doc, "trade");
      const lbl = best.secondaryFormatted ? `${best.objectiveFormatted} · ${best.secondaryFormatted}` : best.objectiveFormatted;
      state.commit([{ op: "upsertCase", case: { ...makeCase(id, `Trade: ${best.archetype ?? p.objectiveSymbol.slice(0, 14)}`, best.overrides), status: "proposed", activeCounts: best.activeCounts, tabSelections: best.tabSelections, mutedCards: best.mutedCards } }, { op: "setActiveCases", caseIds: [id] }], `Stamp trade-off ${lbl}`);
      playGameTone("pass"); state.showToast(`Stamped ${best.archetype ?? "Trade-Off"} → ${lbl} (${best.passingGates}/${best.totalGates} gates)`);
    };
    goalBar.append(goalPills, btnOpt); body.appendChild(goalBar);
    const cards = Object.values(state.doc.cards).filter((c) => c.model && !c.muted && c.visual?.type !== "view");
    // Compact Derived Outputs & Goals section so users can tag ↓/↑ on outputs right inside Trade
    const outRows: Array<{ cardId: string; cardName: string; sym: string; fmt: string; opt: "minimize" | "maximize" | null }> = [];
    for (const c of cards) {
      const ce = state.snap.cards[c.id], tab = activeTabOf(c, ce); if (!ce || !tab) continue;
      const litSyms = new Set(tab.lines.map((l) => parseScrubLiteral(l)?.sym).filter(Boolean)), bound = new Set(ce.boundSymbols);
      for (const [sym, se] of Object.entries(ce.symbols)) {
        if (se.error || bound.has(sym) || litSyms.has(sym) || (se.value.kind !== "scalar" && se.value.kind !== "ensemble")) continue;
        outRows.push({ cardId: c.id, cardName: c.name, sym, fmt: se.formatted, opt: c.model!.symbols[sym]?.optimize ?? null });
      }
    }
    if (outRows.length) {
      const oGrp = el("div", "ws-knob-group");
      oGrp.appendChild(el("div", "ws-knob-hdr", "Outputs & Goals"));
      for (const o of outRows.slice(0, 8)) {
        const top = el("div", "ws-knob-top");
        const optBtn = el("button", `ws-opt-btn${o.opt ? " active" : ""}`, o.opt === "minimize" ? "↓" : o.opt === "maximize" ? "↑" : "·");
        optBtn.title = `Tag ${o.sym} as trade-off goal (↓ Min / ↑ Max / none)`;
        optBtn.onclick = () => { const m = state.doc.cards[o.cardId]?.model?.symbols[o.sym] ?? { scaleBy: "none" as const, lock: "tunable" as const, role: "design" as const }; const next = o.opt === null ? "minimize" : o.opt === "minimize" ? "maximize" : null; state.commit([{ op: "setSymbolMeta", cardId: o.cardId, symbol: o.sym, meta: { ...m, optimize: next } }], `Set ${o.sym} goal → ${next ?? "none"}`); };
        top.append(el("code", "ws-knob-sym", o.sym), el("span", "ws-knob-val", o.fmt), optBtn);
        oGrp.appendChild(top);
      }
      body.appendChild(oGrp);
    }
    let total = 0;
    for (const card of cards) {
      const ce = state.snap.cards[card.id], tab = activeTabOf(card, ce);
      if (!tab) continue;
      const rows = tab.lines.map((line, lineIndex) => ({ line, lineIndex, lit: parseScrubLiteral(line) })).filter((r) => Boolean(r.lit));
      if (!rows.length) continue;
      const grp = el("div", "ws-knob-group"), hdrRow = el("div", "ws-knob-top");
      grp.onmouseenter = () => { state.hoveredCardId = card.id; state.scheduleDraw(); };
      grp.onmouseleave = () => { if (state.hoveredCardId === card.id) { state.hoveredCardId = null; state.scheduleDraw(); } };
      hdrRow.appendChild(el("div", "ws-knob-hdr", card.name));
      const hActs = el("div", "pill-row");
      if (card.count > 1) {
        const bDn = el("button", "ws-opt-btn", "−"), bUp = el("button", "ws-opt-btn", "+");
        bDn.onclick = () => { if (card.count > 1) state.commit([{ op: "setCount", cardId: card.id, count: card.count - 1 }], `Count ${card.name} → ${card.count - 1}×`); };
        bUp.onclick = () => state.commit([{ op: "setCount", cardId: card.id, count: card.count + 1 }], `Count ${card.name} → ${card.count + 1}×`);
        hActs.append(bDn, el("span", "ws-knob-val", `${card.count}×`), bUp);
      }
      const bAddP = el("button", "ws-opt-btn", "+");
      bAddP.title = `Add a new parameter to ${card.name}`;
      bAddP.onclick = () => { const raw = window.prompt(`Add parameter to ${card.name} (e.g. k = 10 W):`); if (raw?.trim()) state.commit([{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: [...tab.lines, raw.trim().replaceAll("+-", "±")] }], `Add param to ${card.name}`); };
      hActs.appendChild(bAddP); hdrRow.appendChild(hActs);
      grp.appendChild(hdrRow);
      for (const { line, lineIndex, lit } of rows) {
        if (!lit) continue; total++;
        const meta = card.model!.symbols[lit.sym], isSacred = meta?.lock === "sacred";
        const env = state.knobEnvelopes.get(`${card.id}.${lit.sym}`);
        const lo = env?.min ?? (lit.num > 0 ? lit.num * 0.45 : lit.num - 10), hi = env?.max ?? (lit.num > 0 ? lit.num * 1.55 : lit.num + 10);
        const row = el("div", `ws-knob-row${isSacred ? " is-sacred" : ""}`);
        const top = el("div", "ws-knob-top");
        const valSpan = el("span", "ws-knob-val", fmtDisplayValUnit(lit.num, lit.unit));
        const optDir = meta?.optimize ?? null;
        const optBtn = el("button", `ws-opt-btn${optDir ? " active" : ""}`, optDir === "minimize" ? "↓" : optDir === "maximize" ? "↑" : "·");
        optBtn.title = `Optimization direction: ${optDir ?? "none"} (click to cycle ↓ Min / ↑ Max / none)`;
        optBtn.onclick = () => { const next = optDir === null ? "minimize" : optDir === "minimize" ? "maximize" : null; state.commit([{ op: "setSymbolMeta", cardId: card.id, symbol: lit.sym, meta: { ...(meta ?? { scaleBy: "none", lock: "tunable" }), optimize: next } }], `Set ${lit.sym} optimize → ${next ?? "none"}`); };
        const lockBtn = el("button", `ws-lock-btn${isSacred ? " active" : ""}`);
        lockBtn.innerHTML = ICON_LOCK; lockBtn.title = isSacred ? "Unlock parameter" : "Lock as Sacred";
        lockBtn.onclick = () => state.commit([{ op: "setSymbolMeta", cardId: card.id, symbol: lit.sym, meta: { ...(meta ?? { scaleBy: "none" }), lock: isSacred ? "tunable" : "sacred" } }], `Toggle lock ${lit.sym}`);
        top.append(el("code", "ws-knob-sym", lit.sym), valSpan, optBtn, lockBtn);
        const track = el("div", "ws-knob-track");
        if (env?.passMask.length) track.innerHTML = `<div class="ws-ribbon">${env.passMask.map((ok) => `<span style="background:${ok ? "var(--pass)" : "var(--fail)"}"></span>`).join("")}</div>`;
        const slider = el("input", "ws-slider") as HTMLInputElement;
        slider.type = "range"; slider.min = String(lo); slider.max = String(hi); slider.step = String((hi - lo) / 120 || 0.1);
        slider.value = String(clamp(lit.num, lo, hi)); slider.disabled = isSacred;
        slider.oninput = () => { const v = Number(Number(slider.value).toPrecision(4)); valSpan.textContent = fmtDisplayValUnit(v, lit.unit); state.snap = state.engine.previewEvaluate([{ cardId: card.id, symbol: lit.sym, value: v, unit: lit.unit || "1" }]); state.scheduleDraw(); };
        slider.onchange = () => { const patched = patchAssignmentLine(line, Number(Number(slider.value).toPrecision(4))); if (patched) { const next = [...tab.lines]; next[lineIndex] = patched; state.commit([{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: next }], `Tune ${lit.sym}`); } };
        track.appendChild(slider); row.append(top, track); grp.appendChild(row);
      }
      body.appendChild(grp);
    }
    if (!total) body.innerHTML = `<div class="explore-empty">Add cards with numeric parameters to sculpt live.</div>`;
  }

  function renderStressBody(body: HTMLElement): void {
    ensureCaches(); body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const res = state.engine.adversarialStress(activeCaseStack(state));
    const survived = res.scenarios.filter((s) => s.afterPassingGates >= s.totalGates && s.addedErrors === 0).length;
    const head = el("div", "ws-stress-head");
    head.innerHTML = `<div class="ws-score"><span>Survival</span><b class="${survived < res.scenarios.length ? "fail" : "pass"}">${survived}/${res.scenarios.length} corners</b></div>`;
    const acts = el("div", "pill-row");
    const btnProve = el("button", "hud-btn", "Prove Bounds");
    btnProve.onclick = () => { const t0 = performance.now(); boundCache = state.engine.verifyBounds({ caseIds: activeCaseStack(state) }); boundCache.runtimeMs = performance.now() - t0; playGameTone(boundCache.overallStatus === "proven" ? "pass" : "fail"); renderStressBody(body); };
    const btnHarden = el("button", "hud-btn primary-btn", "Harden");
    btnHarden.onclick = () => { if (!state.previewBackSolve()) state.showToast("All gates passing or no tunable knobs"); };
    acts.append(btnProve, btnHarden); head.appendChild(acts); body.appendChild(head);
    if (boundCache) {
      const bc = boundCache, stCls = bc.overallStatus === "proven" ? "pass" : "fail", card = el("div", "ws-knob-group");
      const top = el("div", "ws-knob-top");
      top.innerHTML = `<span class="ws-knob-hdr">Guaranteed Bounds</span><span class="pareto-gates ${stCls}">${bc.overallStatus.toUpperCase()} · ${bc.provenGates}/${bc.totalGates} · ${bc.runtimeMs.toFixed(1)}ms</span>`;
      const btnCert = el("button", "ws-head-btn", "Cert .json");
      btnCert.onclick = () => downloadBlob(JSON.stringify(bc, null, 2), "application/json", `${state.doc.id}.bound-cert.json`);
      const btnLean = el("button", "ws-head-btn", "Cert .lean");
      btnLean.onclick = () => downloadBlob(state.engine.emitBoundLeanCert(bc), "text/plain", `${state.doc.id}.bound-cert.lean`);
      top.append(btnCert, btnLean); card.appendChild(top);
      for (const g of bc.gates) {
        const row = el("button", "pareto-card");
        row.innerHTML = `<div class="pareto-card-top"><span class="pareto-arch">${escapeHtml(g.gateRaw)}</span><span class="pareto-gates ${g.status === "proven" ? "pass" : "fail"}">${g.status.toUpperCase()} [${Math.round(g.minMarginPct)}..${Math.round(g.maxMarginPct)}%]</span></div><div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(g.counterexampleSummary ?? `${g.subBoxesChecked} affine box${g.subBoxesChecked === 1 ? "" : "es"} certified`)}</span></div>`;
        if (g.status === "refuted" && Object.keys(g.counterexampleOverrides).length) {
          row.onmouseenter = () => { state.baselineSnap = state.baselineSnap ?? state.snap; state.snap = state.engine.previewCaseOverlay({ summary: g.counterexampleSummary ?? g.gateRaw, overrides: g.counterexampleOverrides }); state.scheduleDraw(); };
          row.onmouseleave = () => { if (state.baselineSnap) { state.snap = state.baselineSnap; state.baselineSnap = null; state.scheduleDraw(); } };
          row.onclick = () => { const id = uniqueCaseId(state.doc, "refuted"); state.commit([{ op: "upsertCase", case: { ...makeCase(id, `Refuted: ${g.cardName}`, g.counterexampleOverrides), status: "proposed" } }, { op: "setActiveCases", caseIds: [id] }], `Adopt counterexample for ${g.gateRaw}`); state.showToast("Adopted counterexample as Proposed Case"); };
        }
        card.appendChild(row);
      }
      body.appendChild(card);
    }
    if (!res.scenarios.length) { body.appendChild(el("div", "explore-empty", "No adversarial failure corners found.")); return; }
    for (const s of res.scenarios) {
      const fail = s.afterPassingGates < s.totalGates || s.addedErrors > 0;
      const btn = el("button", `pareto-card${fail ? "" : " active"}`);
      btn.innerHTML = `<div class="pareto-card-top"><span class="pareto-arch">${escapeHtml(s.label)}</span><span class="pareto-gates ${fail ? "fail" : "pass"}">${Math.round(s.worstMarginBeforePct)}% → ${Math.round(s.worstMarginAfterPct)}%</span></div><div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(s.summary)}</span><span class="pareto-gates ${fail ? "fail" : "pass"}">${s.afterPassingGates}/${s.totalGates}</span></div>`;
      btn.onmouseenter = () => { state.baselineSnap = state.baselineSnap ?? state.snap; state.snap = state.engine.previewCaseOverlay({ summary: s.summary, overrides: s.overrides, activeCounts: s.activeCounts, mutedCards: s.mutedCards }); state.scheduleDraw(); };
      btn.onmouseleave = () => { if (state.baselineSnap) { state.snap = state.baselineSnap; state.baselineSnap = null; state.scheduleDraw(); } };
      btn.onclick = () => { const id = uniqueCaseId(state.doc, "stress"); state.commit([{ op: "upsertCase", case: { ...makeCase(id, `Stress: ${s.label}`, s.overrides), activeCounts: s.activeCounts, mutedCards: s.mutedCards } }, { op: "setActiveCases", caseIds: [id] }], `Adopt stress corner: ${s.label}`); state.showToast(`Adopted Case: Stress: ${s.label}`); };
      body.appendChild(btn);
    }
  }

  function renderAuditBody(body: HTMLElement): void {
    body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const audit = getAudit(), cov = audit.coverage;
    const covPill = (lbl: string, val: string, cls = "") => `<div class="ws-budget-pill${cls ? ` ${cls}` : ""}"><span>${lbl}</span><b>${val}</b></div>`;
    const strip = el("div", "ws-budget-strip");
    strip.innerHTML = covPill("Enforced", `${cov.passingEnforcedGates}/${cov.enforcedGates}`, cov.passingEnforcedGates < cov.enforcedGates ? "fail" : cov.enforcedGates > 0 ? "pass" : "") + covPill("Ungrounded", String(cov.ungroundedHardGates), cov.ungroundedHardGates > 0 ? "warn" : "") + covPill("Muted", String(cov.mutedGates), cov.mutedGates > 0 ? "warn" : "") + covPill("Stale", String(cov.staleProvenanceLinks), cov.staleProvenanceLinks > 0 ? "warn" : "");
    body.appendChild(strip);

    const draftFromActive = (id: string, name: string) => { const cur = state.getOverlayCase(); return cur ? { ...JSON.parse(JSON.stringify(cur)), id, name, status: "draft" as const } : makeCase(id, name); };
    const breakEvenOverride = (r: DecisionReversal): string | null => {
      const cur = state.getOverlayCase(), ov = cur?.overrides[`${r.cardId}.${r.symbol}`] ?? cur?.overrides[r.symbol];
      const lit = activeTabOf(state.doc.cards[r.cardId], state.snap.cards[r.cardId])?.lines.map(parseScrubLiteral).find((l) => l?.sym === r.symbol);
      const base = ov ? parseQtyText(ov) : lit ? { num: lit.num, unit: lit.unit } : null;
      if (!base) return null;
      return fmtValUnit(base.num * (1 + ((r.direction === "-" ? -1 : 1) * (r.breakEvenErrorPct + 0.5)) / 100), base.unit, 5);
    };
    const addAuditRow = (grp: HTMLElement, topHtml: string, descTxt: string, tip: string, cardId: string, actLabel: string, onAct: () => void) => {
      const row = el("div", "audit-row"), top = el("div", "audit-top"), desc = el("div", "pareto-desc", descTxt), acts = el("div", "audit-acts");
      top.innerHTML = topHtml; desc.title = tip;
      const bJump = el("button", "ws-head-btn", "Jump"), bAct = el("button", "ws-head-btn", actLabel);
      bJump.onclick = () => state.selectCard(cardId, true); bAct.onclick = onAct;
      acts.append(bJump, bAct); row.append(top, desc, acts); grp.appendChild(row);
    };

    if (audit.recommendedQuestions.length) {
      const grp = el("div", "ws-knob-group"); grp.appendChild(el("div", "ws-knob-hdr", "Recommended Questions"));
      for (const q of audit.recommendedQuestions) { const row = el("div", "audit-q"); row.innerHTML = `<span class="ctx-icon">${ICON_HELP}</span><span>${escapeHtml(q)}</span>`; grp.appendChild(row); }
      body.appendChild(grp);
    }
    if (audit.decisionReversals.length) {
      const grp = el("div", "ws-knob-group"); grp.appendChild(el("div", "ws-knob-hdr", `Decision Reversals (${audit.decisionReversals.length})`));
      for (const r of audit.decisionReversals) {
        const gBadge = r.grounding !== "verified" ? `<span class="audit-badge warn">${escapeHtml(r.grounding.toUpperCase())}</span>` : "";
        addAuditRow(grp, `<code class="ws-knob-sym">${escapeHtml(r.symbol)}</code><span class="audit-card-sub">${escapeHtml(r.cardName)}</span>${gBadge}<span class="pareto-gates ${r.breakEvenErrorPct <= 15 ? "fail" : ""}">${escapeHtml(r.direction)}${r.breakEvenErrorPct.toFixed(1)}%</span>`, `Flips: ${r.flipsWhat}`, r.summary, r.cardId, "Test Corner", () => {
          const rhs = breakEvenOverride(r); if (!rhs) { state.showToast(`Cannot perturb ${r.symbol}`); return; }
          const id = uniqueCaseId(state.doc, "corner"), k = draftFromActive(id, `Corner: ${r.symbol} ${r.direction}${r.breakEvenErrorPct.toFixed(0)}%`);
          k.overrides[`${r.cardId}.${r.symbol}`] = rhs;
          state.commit([{ op: "upsertCase", case: k }, { op: "setActiveCases", caseIds: [id] }], `Test corner ${r.symbol}`);
          state.selectCard(r.cardId, true); state.showToast(`Draft Case: ${r.symbol} = ${rhs}`);
        });
      }
      body.appendChild(grp);
    }
    if (audit.gateRelaxations.length) {
      const grp = el("div", "ws-knob-group"); grp.appendChild(el("div", "ws-knob-hdr", `Gate Relaxations (${audit.gateRelaxations.length})`));
      for (const g of audit.gateRelaxations) {
        const badge = g.soleBlocker ? `<span class="audit-badge warn">SOLE BLOCKER</span>` : g.mutingUnlocksFeasibility ? `<span class="audit-badge">UNLOCKS</span>` : "";
        addAuditRow(grp, `<code class="ws-knob-sym">${escapeHtml(g.raw)}</code><span class="audit-card-sub">${escapeHtml(g.cardName)}</span>${badge}<span class="pareto-gates ${g.pass ? "pass" : "fail"}">${g.marginPct >= 0 ? "+" : ""}${Math.round(g.marginPct)}%</span>`, g.summary, g.summary, g.cardId, "Lift as Case", () => {
          const id = uniqueCaseId(state.doc, "lift"), k = draftFromActive(id, `Lift: ${g.cardName.slice(0, 14)}`);
          k.mutedGates = { ...(k.mutedGates ?? {}), [g.cardId]: Array.from(new Set([...(k.mutedGates?.[g.cardId] ?? []), g.gateKey])) };
          state.commit([{ op: "upsertCase", case: k }, { op: "setActiveCases", caseIds: [id] }], `Lift gate ${g.raw}`);
          state.showToast(`Draft Case lifted gate: ${g.raw}`);
        });
      }
      body.appendChild(grp);
    }
    if (!audit.recommendedQuestions.length && !audit.decisionReversals.length && !audit.gateRelaxations.length) body.appendChild(el("div", "explore-empty", "No decision reversals or binding gate relaxations detected."));
  }

  function discoverBudgetMetrics(): Array<[string, { count: number; rollup: boolean; unit: string }]> {
    const symCounts = new Map<string, { count: number; rollup: boolean; unit: string }>();
    for (const c of Object.values(state.doc.cards)) {
      if (!c.model || c.muted || c.visual?.type === "view") continue;
      for (const [sym, se] of Object.entries(state.snap.cards[c.id]?.symbols ?? {})) {
        const v = se.value; if (v.kind !== "scalar" && v.kind !== "ensemble") continue;
        const val = v.kind === "scalar" ? v.value : v.nominal; if (!Number.isFinite(val) || val <= 0 || !v.unit || v.unit === "1") continue;
        const cur = symCounts.get(sym) ?? { count: 0, rollup: false, unit: v.unit };
        cur.count++; if (c.model.symbols[sym]?.rollup) cur.rollup = true;
        symCounts.set(sym, cur);
      }
    }
    return Array.from(symCounts.entries()).sort((a, b) => Number(b[1].rollup) - Number(a[1].rollup) || b[1].count - a[1].count || a[0].localeCompare(b[0]));
  }

  function buildBudgetBar(sn: AppState["snap"], k: AppState["doc"]["cases"][number], metricSym: string, metricUnit: string, maxTotal: number): { bar: HTMLElement; total: number } {
    const segs: Array<{ cardId: string; label: string; tags: string[]; val: number }> = [];
    for (const c of Object.values(state.doc.cards)) {
      if (!c.model || c.muted || k.mutedCards.includes(c.id) || c.visual?.type === "view") continue;
      const se = sn.cards[c.id]?.symbols[metricSym]; if (!se) continue;
      const v = se.value; if (v.kind !== "scalar" && v.kind !== "ensemble") continue;
      const raw = v.kind === "scalar" ? v.value : v.nominal; if (!Number.isFinite(raw) || raw <= 0 || v.unit !== metricUnit) continue;
      const tab = activeTabOf(c, sn.cards[c.id]);
      const label = c.model.tabs.length > 1 && tab ? tab.name : c.name;
      segs.push({ cardId: c.id, label, tags: c.tags, val: raw });
    }
    segs.sort((a, b) => b.val - a.val);
    const total = segs.reduce((s, x) => s + x.val, 0), denom = Math.max(1e-12, maxTotal || total);
    const bar = el("div", "ws-budget-bar");
    for (const seg of segs) {
      const wPct = (seg.val / denom) * 100, share = Math.round((seg.val / Math.max(1e-12, total)) * 100);
      const piece = el("div", "ws-budget-seg");
      piece.style.width = `${Math.max(2, wPct).toFixed(1)}%`; piece.style.background = subsystemAccent(seg.tags);
      piece.title = `${seg.label}: ${fmtValUnit(seg.val, metricUnit)} (${share}%)`;
      const w0 = seg.label.split(/\s+/), shortLbl = /^\d/.test(w0[0] ?? "") && w0[1] ? `${w0[0]} ${w0[1]}` : (w0[0] ?? seg.label);
      if (wPct >= 14) piece.textContent = `${shortLbl} ${share}%`;
      piece.onmouseenter = (e) => { e.stopPropagation(); state.hoveredCardId = seg.cardId; state.scheduleDraw(); };
      piece.onmouseleave = () => { if (state.hoveredCardId === seg.cardId) { state.hoveredCardId = null; state.scheduleDraw(); } };
      bar.appendChild(piece);
    }
    return { bar, total };
  }

  function forkConcept(src?: AppState["doc"]["cases"][number]): void {
    const id = uniqueCaseId(state.doc, "concept"), name = `Concept ${state.doc.cases.length + 1}`;
    const base = src ? { ...JSON.parse(JSON.stringify(src)), id, name, status: "draft" as const } : makeCase(id, name);
    state.commit([{ op: "upsertCase", case: base }, { op: "setActiveCases", caseIds: [id] }], `Fork ${name}`);
    state.showToast(`Forked ${name} — swap subsystem tabs or tune parameters to diverge`);
  }

  function renderBudgetBody(body: HTMLElement, node: PaneNode): void {
    body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const cases = state.doc.cases.length ? state.doc.cases : [makeCase("nominal", "Current")];
    const activeId = state.snap.activeCases[0] ?? cases[0]?.id, metrics = discoverBudgetMetrics();
    if (!metrics.length) { body.innerHTML = `<div class="explore-empty">Add cards with dimensioned quantities to see proportional physical sizing across subsystems.</div>`; return; }
    const [metricSym, metricInfo] = metrics[(node.axisOffset ?? 0) % metrics.length];
    const rows = cases.map((k) => { const sn = k.id === activeId ? state.snap : state.engine.evaluateActive([k.id]); return { k, sn, total: buildBudgetBar(sn, k, metricSym, metricInfo.unit, 1).total }; });
    const maxTotal = Math.max(1e-12, ...rows.map((r) => r.total));
    const hdr = el("div", "ws-budget-hdr");
    hdr.innerHTML = `<span>Proportional <b>${escapeHtml(metricSym)}</b> (${escapeHtml(metricInfo.unit)})</span>`;
    const bFork = el("button", "ws-head-btn", "+ Fork Concept"); bFork.onclick = () => forkConcept(cases.find((c) => c.id === activeId));
    hdr.appendChild(bFork); body.appendChild(hdr);
    for (const { k, sn } of rows) {
      const card = el("div", `ws-budget-concept${k.id === activeId ? " active" : ""}`), ok = sn.passingGates >= sn.totalGates;
      const { bar, total } = buildBudgetBar(sn, k, metricSym, metricInfo.unit, maxTotal);
      card.innerHTML = `<div class="ws-knob-top"><b class="ws-concept-name">${escapeHtml(k.name)}</b><span class="ws-knob-val">${escapeHtml(fmtValUnit(total, metricInfo.unit))}</span><span class="pareto-gates ${ok ? "pass" : "fail"}">${sn.passingGates}/${sn.totalGates}</span></div>`;
      card.appendChild(bar);
      card.onclick = () => { if (k.id !== activeId) state.commit([{ op: "setActiveCases", caseIds: [k.id] }], `Switch to ${k.name}`); };
      body.appendChild(card);
    }
  }

  function renderCompareBody(body: HTMLElement): void {
    body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const m = state.engine.compareCases(), activeId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
    const hdrs = m.columns.map((c) => `<th class="clickable${c.caseId === activeId ? " active-col" : ""}" data-case-id="${escapeHtml(c.caseId)}">${escapeHtml(c.name)} <span style="color:${c.passingGates === c.totalGates ? "var(--pass)" : "var(--fail)"}">(${c.passingGates}/${c.totalGates})</span></th>`).join("");
    const rows = m.rows.map((r) => `<tr${r.kind === "rollup" ? ' class="rollup-row"' : ""}><td>${escapeHtml(r.label)}</td>${r.cells.map((c) => `<td>${escapeHtml(c.formatted)}${c.deltaPct != null && Math.abs(c.deltaPct) > 0.05 ? `<span class="delta-neutral">${c.deltaPct > 0 ? "+" : ""}${c.deltaPct.toFixed(1)}%</span>` : ""}</td>`).join("")}</tr>`).join("");
    body.innerHTML = `<table class="compare-table"><thead><tr><th>Metric</th>${hdrs}</tr></thead><tbody>${rows}</tbody></table>`;
    body.querySelectorAll<HTMLElement>("th[data-case-id]").forEach((th) => { th.onclick = () => { if (th.dataset.caseId) state.commit([{ op: "setActiveCases", caseIds: [th.dataset.caseId] }]); }; });
  }

  function renderCalibrateBody(body: HTMLElement): void {
    body.className = "ws-body ws-scroll"; body.innerHTML = "";
    const opts: Array<{ cardId: string; cardName: string; symbol: string; formatted: string }> = [];
    for (const ce of Object.values(state.snap.cards)) {
      const card = state.doc.cards[ce.cardId]; if (!card || card.muted || !card.model) continue;
      const tab = activeTabOf(card, ce), litSyms = new Set((tab?.lines ?? []).map((l) => l.match(LITERAL_SCRUB_RE)?.[1]).filter(Boolean)), bound = new Set(ce.boundSymbols);
      for (const [sym, se] of Object.entries(ce.symbols)) if (!se.error && (se.value.kind === "scalar" || se.value.kind === "ensemble") && !bound.has(sym) && !litSyms.has(sym)) opts.push({ cardId: card.id, cardName: card.name, symbol: sym, formatted: se.value.kind === "ensemble" ? fmtValUnit(se.value.nominal, se.value.unit) : se.formatted });
    }
    if (!opts.length) { body.innerHTML = `<div class="explore-empty">Add cards with computed outputs to calibrate against bench measurements.</div>`; return; }
    const addRow = el("div", "cal-add"), sel = el("select", "pareto-obj-select") as HTMLSelectElement, inp = el("input", "cal-input") as HTMLInputElement;
    sel.innerHTML = opts.map((o) => `<option value="${escapeHtml(`${o.cardId}::${o.symbol}`)}">${escapeHtml(`${o.cardName.split(" ")[0]} · ${o.symbol}`)}</option>`).join("");
    inp.placeholder = opts[0].formatted; sel.onchange = () => { const h = opts.find((o) => `${o.cardId}::${o.symbol}` === sel.value); if (h) inp.placeholder = h.formatted; };
    addRow.append(sel, inp);
    const acts = el("div", "cal-add-actions"), bAdd = el("button", "hud-btn", "+ Add"), bFit = el("button", "hud-btn primary-btn", "Fit to Bench");
    bFit.disabled = !calTargets.length;
    const runFit = () => {
      if (!calTargets.length) return;
      calResult = state.engine.calibrate({ targets: calTargets, caseIds: activeCaseStack(state) });
      state.benchResiduals.clear();
      for (const r of calResult.residuals) { const l = state.benchResiduals.get(r.cardId) ?? []; l.push({ symbol: r.symbol, errorPct: r.errorAfterPct }); state.benchResiduals.set(r.cardId, l); }
      if (Object.keys(calResult.overrides).length) { state.baselineSnap = state.baselineSnap ?? state.snap; state.snap = state.engine.previewCaseOverlay({ summary: "Bench Calibration", overrides: calResult.overrides }); state.scheduleDraw(); }
      renderCalibrateBody(body);
    };
    bAdd.onclick = () => { const m = inp.value.trim(); if (!m) { inp.focus(); return; } const [cardId, symbol] = sel.value.split("::"); if (cardId && symbol) { calTargets.push({ cardId, symbol, measured: m, operatingOverrides: {} }); calResult = null; renderCalibrateBody(body); } };
    bFit.onclick = runFit; acts.append(bAdd, bFit); body.append(addRow, acts);
    for (let i = 0; i < calTargets.length; i++) {
      const t = calTargets[i], row = el("div", "cal-row cal-target");
      row.innerHTML = `<span class="cal-label">${escapeHtml(state.doc.cards[t.cardId]?.name ?? t.cardId)} · <code>${escapeHtml(t.symbol)}</code></span><span class="cal-val">${escapeHtml(t.measured)}</span>`;
      const rm = el("button", "cal-rm", "×"); rm.onclick = () => { calTargets.splice(i, 1); calResult = null; renderCalibrateBody(body); };
      row.appendChild(rm); body.appendChild(row);
    }
    if (calResult) {
      const res = calResult, mEl = el("div", "cal-metrics");
      mEl.innerHTML = `<span>RMSE: <b>${res.rmseBeforePct.toFixed(1)}% → ${res.rmseAfterPct.toFixed(1)}%</b></span><span>R² = <b>${Number.isFinite(res.rSquared) ? res.rSquared.toFixed(2) : "—"}</b></span><span class="pareto-gates ${res.converged ? "pass" : "fail"}">${res.converged ? "FIT" : `${res.iterations}it`}</span>`;
      body.appendChild(mEl);
      if (Object.keys(res.overrides).length) {
        const bAdopt = el("button", "hud-btn primary-btn", "Adopt Calibrated Case");
        bAdopt.onclick = () => { const id = uniqueCaseId(state.doc, "cal"); state.commit([{ op: "upsertCase", case: { ...makeCase(id, "Calibrated (Bench)", res.overrides), status: "proposed" } }, { op: "setActiveCases", caseIds: [id] }], "Adopt Bench Calibration"); state.showToast("Adopted Calibrated (Bench) Case"); };
        body.appendChild(bAdopt);
      }
    }
  }

  function mountVisualCanvasPane(body: HTMLElement, node: PaneNode): void {
    body.className = "ws-body ws-col"; body.innerHTML = "";
    const cvWrap = el("div", "ws-cv-wrap"), cv = el("canvas", "ws-canvas");
    cvWrap.appendChild(cv); body.appendChild(cvWrap);
    const draw = () => {
      const dpr = window.devicePixelRatio || 1, w = Math.max(80, cv.clientWidth), h = Math.max(60, cv.clientHeight);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const ctx = cv.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = getTheme(state.theme).palette;
      if (node.view === "map3d") {
        const res = getMap3D(node.axisOffset ?? 0);
        const px = proposalAxisVal(res.xCardId, res.xSymbol, res.xUnit, res.xCurrent);
        const prop = px !== null ? { x: px, y: proposalAxisVal(res.yCardId, res.ySymbol, res.yUnit, res.yCurrent) ?? res.yCurrent, z: proposalAxisVal(res.zCardId, res.zSymbol, res.zUnit, res.zCurrent) ?? res.zCurrent } : null;
        drawMap3DVolume(ctx, 4, 4, w - 8, h - 8, res, node.yaw ?? -0.62, node.pitch ?? 0.44, t, prop);
      } else if (node.view === "map2d") {
        const res = getMap2D(node.axisOffset ?? 0);
        drawMap2DCanvas(ctx, w, h, res, { doc: state.doc, snap: state.snap, theme: state.theme, showCrosshair: true });
        const px = proposalAxisVal(res.xCardId, res.xSymbol, res.xUnit, res.xCurrent);
        if (px !== null) drawMap2DProposal(ctx, 0, 0, w, h, res, px, proposalAxisVal(res.yCardId, res.ySymbol, res.yUnit, res.yCurrent) ?? res.yCurrent);
        const cur = paneMapCursors.get(node.id); if (cur) drawMap2DCrosshair(ctx, 0, 0, w, h, res, cur.x, cur.y);
      } else if (node.view === "pareto") drawParetoViewCard(ctx, 0, -30, w, h + 30, getPareto(), t, activeParetoId);
      else if (node.view === "tornado") drawTornadoViewCard(ctx, 0, -30, w, h + 30, getTornado(), t);
    };
    let activeParetoId: string | null = null;
    if (node.view === "pareto") {
      const pRes = getPareto(), sorted = [...pRes.frontier].sort((a, b) => a.objectiveValue - b.objectiveValue);
      if (sorted.length) {
        const scrubRow = el("div", "ws-trade-scrub"), readout = el("span", "ws-trade-read", "Glide curve or drag slider to explore trade-offs");
        const slider = el("input", "ws-slider") as HTMLInputElement;
        slider.type = "range"; slider.min = "0"; slider.max = String(Math.max(0, sorted.length - 1)); slider.step = "1"; slider.value = String(Math.floor(sorted.length / 2));
        const btnStamp = el("button", "ws-head-btn", "Stamp Case");
        const adoptCand = (cand: typeof sorted[number]) => { const id = uniqueCaseId(state.doc, "trade"); state.commit([{ op: "upsertCase", case: { ...makeCase(id, cand.archetype ?? cand.summary.slice(0, 22), cand.overrides), activeCounts: cand.activeCounts, tabSelections: cand.tabSelections, mutedCards: cand.mutedCards } }, { op: "setActiveCases", caseIds: [id] }], `Adopt ${cand.archetype ?? "Trade-Off"}`); playGameTone("pass"); state.showToast(`Stamped Case: ${cand.archetype ?? cand.objectiveFormatted}`); };
        const previewIdx = (idx: number) => {
          const cand = sorted[clamp(idx, 0, sorted.length - 1)]; if (!cand) return;
          activeParetoId = cand.id; slider.value = String(clamp(idx, 0, sorted.length - 1));
          readout.textContent = `${cand.archetype ? `${cand.archetype} · ` : ""}${cand.objectiveFormatted}${cand.secondaryFormatted ? ` vs ${cand.secondaryFormatted}` : ""} · ${Math.round(cand.worstMarginPct)}%`;
          state.baselineSnap = state.baselineSnap ?? state.snap; state.snap = state.engine.previewCaseOverlay(cand); draw(); state.scheduleDraw();
        };
        const clearPreview = () => { if (state.baselineSnap) { state.snap = state.baselineSnap; state.baselineSnap = null; state.scheduleDraw(); } };
        slider.oninput = () => previewIdx(Number(slider.value));
        btnStamp.onclick = () => { const c = sorted[Number(slider.value)]; if (c) adoptCand(c); };
        cv.style.cursor = "crosshair";
        cv.onpointermove = (e) => { const r = cv.getBoundingClientRect(), tNorm = clamp((e.clientX - r.left - 36) / Math.max(1, r.width - 54), 0, 1); previewIdx(Math.round(tNorm * (sorted.length - 1))); };
        cv.onpointerleave = () => { activeParetoId = null; clearPreview(); draw(); };
        cv.onclick = () => { const c = sorted.find((x) => x.id === activeParetoId) ?? sorted[Number(slider.value)]; if (c) adoptCand(c); };
        scrubRow.append(readout, slider, btnStamp); body.appendChild(scrubRow);
      }
    } else if (node.view === "map3d") {
      let drag = false, sx = 0, sy = 0, syaw = -0.62, spitch = 0.44; cv.style.cursor = "grab";
      cv.onpointerdown = (e) => { drag = true; sx = e.clientX; sy = e.clientY; syaw = node.yaw ?? -0.62; spitch = node.pitch ?? 0.44; cv.setPointerCapture(e.pointerId); };
      cv.onpointermove = (e) => { if (!drag) return; node.yaw = syaw + (e.clientX - sx) * 0.012; node.pitch = clamp(spitch + (e.clientY - sy) * 0.01, -1.2, 1.2); draw(); };
      cv.onpointerup = (e) => {
        if (!drag) return; drag = false; if (Math.hypot(e.clientX - sx, e.clientY - sy) >= 4) return;
        const res = getMap3D(node.axisOffset ?? 0), r = cv.getBoundingClientRect(), hit = pickMap3DVoxel(4, 4, r.width - 8, r.height - 8, res, node.yaw ?? -0.62, node.pitch ?? 0.44, e.clientX - r.left, e.clientY - r.top);
        if (hit) { commitAxes([[res.xCardId, res.xSymbol, hit.x], [res.yCardId, res.ySymbol, hit.y], [res.zCardId, res.zSymbol, hit.z]], `Snap 3D Voxel (+${Math.round(hit.marginPct)}%)`); playGameTone("pass"); state.showToast(`Snapped to 3D voxel (+${Math.round(hit.marginPct)}% margin)`); }
      };
    } else if (node.view === "map2d") {
      let drag = false; cv.style.cursor = "crosshair";
      const pick = (e: PointerEvent, commit: boolean) => {
        const res = getMap2D(node.axisOffset ?? 0), rect = cv.getBoundingClientRect();
        const tx = clamp((e.clientX - rect.left - MAP2D_PAD.l) / Math.max(1, rect.width - MAP2D_PAD.l - MAP2D_PAD.r), 0, 1);
        const ty = clamp(1 - (e.clientY - rect.top - MAP2D_PAD.t) / Math.max(1, rect.height - MAP2D_PAD.t - MAP2D_PAD.b), 0, 1);
        const x = Number(((res.xValues[0] ?? 0) + tx * ((res.xValues[res.resolution - 1] ?? 1) - (res.xValues[0] ?? 0))).toPrecision(4));
        const y = Number(((res.yValues[0] ?? 0) + ty * ((res.yValues[res.resolution - 1] ?? 1) - (res.yValues[0] ?? 0))).toPrecision(4));
        paneMapCursors.set(node.id, { x, y });
        if (commit) { paneMapCursors.delete(node.id); commitAxes([[res.xCardId, res.xSymbol, x], [res.yCardId, res.ySymbol, y]], `Sculpt ${res.xSymbol} × ${res.ySymbol}`); }
        else { state.snap = state.engine.previewCaseOverlay(map2DOverlay(res, x, y)); draw(); state.scheduleDraw(); }
      };
      cv.onpointerdown = (e) => { drag = true; cv.setPointerCapture(e.pointerId); pick(e, false); };
      cv.onpointermove = (e) => { if (drag) pick(e, false); };
      cv.onpointerup = (e) => { if (!drag) return; drag = false; pick(e, true); };
    }
    visualPaneDrawers.push(draw);
    requestAnimationFrame(draw); new ResizeObserver(draw).observe(cv);
  }

  let primaryCanvasMounted = false;
  function buildDom(node: LayoutNode, totalPanes: number): HTMLElement {
    if (node.kind === "split") {
      const wrap = el("div", `ws-split ${node.dir}`), aWrap = el("div", "ws-slot"), bWrap = el("div", "ws-slot"), gutter = el("div", `ws-gutter ${node.dir}`);
      aWrap.style.flex = `0 0 calc(${(node.ratio * 100).toFixed(2)}% - 2.5px)`; bWrap.style.flex = "1 1 0";
      aWrap.appendChild(buildDom(node.a, totalPanes)); bWrap.appendChild(buildDom(node.b, totalPanes));
      gutter.onpointerdown = (e) => {
        e.preventDefault(); gutter.setPointerCapture(e.pointerId); const r = wrap.getBoundingClientRect();
        const onMove = (ev: PointerEvent) => { node.ratio = clamp(node.dir === "h" ? (ev.clientX - r.left) / Math.max(1, r.width) : (ev.clientY - r.top) / Math.max(1, r.height), 0.16, 0.84); aWrap.style.flex = `0 0 calc(${(node.ratio * 100).toFixed(2)}% - 2.5px)`; state.scheduleDraw(); };
        const onUp = () => { gutter.removeEventListener("pointermove", onMove); gutter.removeEventListener("pointerup", onUp); saveWs(); };
        gutter.addEventListener("pointermove", onMove); gutter.addEventListener("pointerup", onUp);
      };
      wrap.append(aWrap, gutter, bWrap); return wrap;
    }

    const pane = el("div", `ws-pane${totalPanes === 1 ? " is-solo" : ""}`), head = el("div", "ws-head"), sel = el("select", "ws-view-pick") as HTMLSelectElement;
    sel.innerHTML = VIEW_LABELS.map(([v, lbl]) => `<option value="${v}"${v === node.view ? " selected" : ""}>${lbl}</option>`).join("");
    sel.onchange = () => { node.view = sel.value as PaneView; rebuild(); };
    head.appendChild(sel);

    const mid = el("div", "ws-head-mid");
    if (node.view === "map3d" || node.view === "map2d" || node.view === "budget") { const bAx = el("button", "ws-head-btn", node.view === "budget" ? "Metric ↻" : "Axes ↻"); bAx.onclick = () => { node.axisOffset = (node.axisOffset ?? 0) + 1; playGameTone("tick"); rebuild(); }; mid.appendChild(bAx); }
    if (node.view === "pareto" || node.view === "map2d" || node.view === "map3d" || node.view === "stress") { const bAud = el("button", "ws-head-btn", "Audit"); bAud.title = "Open Who Says? Constraint & Assumption Audit"; bAud.onclick = () => { node.view = "audit"; rebuild(); }; mid.appendChild(bAud); }
    else if (node.view === "audit") { const bStr = el("button", "ws-head-btn", "Stress"); bStr.onclick = () => { node.view = "stress"; rebuild(); }; mid.appendChild(bStr); }
    else if (node.view === "canvas" && primaryCanvasMounted) {
      const bMode = el("button", "ws-head-btn", node.visualMode === false ? "Math" : "Visual"), bLens = el("button", "ws-head-btn", (node.lensIdx ?? 0) === 1 ? "Margin" : "Clean");
      bMode.onclick = () => { node.visualMode = node.visualMode === false; bMode.textContent = node.visualMode ? "Visual" : "Math"; state.scheduleDraw(); };
      bLens.onclick = () => { node.lensIdx = (node.lensIdx ?? 0) === 1 ? 0 : 1; bLens.textContent = node.lensIdx === 1 ? "Margin" : "Clean"; state.scheduleDraw(); };
      mid.append(bMode, bLens);
    }
    head.appendChild(mid);

    const acts = el("div", "ws-head-acts"), helpPop = el("div", "ws-help-pop hidden");
    helpPop.innerHTML = `<b>${escapeHtml(VIEW_LABELS.find(([v]) => v === node.view)?.[1] ?? node.view)}</b><p>${escapeHtml(VIEW_HELP[node.view])}</p>`;
    const mkBtn = (svg: string, title: string, fn: () => void) => { const b = el("button", "ws-icon-btn"); b.innerHTML = svg; b.title = title; b.onclick = fn; acts.appendChild(b); };
    mkBtn(ICON_HELP, "About this view & how to use it", () => helpPop.classList.toggle("hidden"));
    mkBtn(ICON_SPLIT_H, "Split Left / Right", () => { tree = splitNodeById(tree, node.id, "h"); rebuild(); });
    mkBtn(ICON_SPLIT_V, "Split Top / Bottom", () => { tree = splitNodeById(tree, node.id, "v"); rebuild(); });
    if (totalPanes > 1) mkBtn(ICON_CLOSE, "Close Pane", () => { tree = removeNodeById(tree, node.id) ?? mkPane("canvas"); rebuild(); });
    const corner = el("div", "ws-corner"); corner.title = "Drag left or down to split pane";
    corner.onpointerdown = (e) => { e.preventDefault(); const sx = e.clientX, sy = e.clientY; corner.setPointerCapture(e.pointerId); const onUp = (ev: PointerEvent) => { corner.removeEventListener("pointerup", onUp); const dx = ev.clientX - sx, dy = ev.clientY - sy; if (Math.hypot(dx, dy) > 18) { tree = splitNodeById(tree, node.id, Math.abs(dx) >= Math.abs(dy) ? "h" : "v"); playGameTone("tick"); rebuild(); } }; corner.addEventListener("pointerup", onUp); };
    acts.appendChild(corner); head.appendChild(acts);
    if (totalPanes > 1) pane.appendChild(head);

    const body = el("div", "ws-body");
    if (node.view === "canvas" && !primaryCanvasMounted) { primaryCanvasMounted = true; body.appendChild(state.canvas); }
    else if (node.view === "canvas") {
      const cv = el("canvas", "ws-canvas"); body.appendChild(cv);
      if (!node.camera) node.camera = { ...state.camera };
      let pan = false, sx = 0, sy = 0;
      cv.onpointerdown = (e) => { pan = true; sx = e.clientX; sy = e.clientY; cv.setPointerCapture(e.pointerId); };
      cv.onpointermove = (e) => { if (!pan || !node.camera) return; node.camera.x += e.clientX - sx; node.camera.y += e.clientY - sy; sx = e.clientX; sy = e.clientY; state.scheduleDraw(); };
      cv.onpointerup = () => { pan = false; };
      cv.onwheel = (e) => { e.preventDefault(); if (!node.camera) return; const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, nz = clamp(node.camera.zoom * Math.exp(-e.deltaY * 0.0015), 0.14, 2.5); node.camera.x = mx - ((mx - node.camera.x) / node.camera.zoom) * nz; node.camera.y = my - ((my - node.camera.y) / node.camera.zoom) * nz; node.camera.zoom = nz; state.scheduleDraw(); };
      secondaryCanvases.push({ node, canvas: cv });
    } else if (node.view === "budget") renderBudgetBody(body, node);
    else if (node.view === "shelf") renderShelfBody(body, state, hud);
    else if (node.view === "knobs") renderKnobsBody(body);
    else if (node.view === "stress") renderStressBody(body);
    else if (node.view === "audit") renderAuditBody(body);
    else if (node.view === "compare") renderCompareBody(body);
    else if (node.view === "calibrate") renderCalibrateBody(body);
    else mountVisualCanvasPane(body, node);

    pane.append(body, helpPop);
    return pane;
  }

  function rebuild(): void {
    const total = countPanes(tree);
    rootEl.classList.toggle("is-split", total > 1);
    document.body.classList.toggle("ws-multi", total > 1);
    secondaryCanvases = []; visualPaneDrawers = []; primaryCanvasMounted = false;
    // Temporarily detach #canvas so innerHTML="" never destroys it
    if (state.canvas.parentElement) state.canvas.parentElement.removeChild(state.canvas);
    rootEl.innerHTML = "";
    rootEl.appendChild(buildDom(tree, total));
    if (!primaryCanvasMounted) { state.canvas.classList.add("hidden"); rootEl.appendChild(state.canvas); }
    else state.canvas.classList.remove("hidden");
    if (btnSplit) btnSplit.classList.toggle("active", total > 1);
    saveWs(); hud.renderHud();
    requestAnimationFrame(() => { if (primaryCanvasMounted) state.fitCameraToCards(undefined, true); state.scheduleDraw(); });
  }

  if (btnSplit) btnSplit.onclick = () => { tree = splitNodeById(tree, firstPane(tree).id, "h"); playGameTone("tick"); rebuild(); };

  const ctrl: WorkspaceController = {
    setPreset(p) { activePreset = p; tree = PRESETS[p](); rebuild(); },
    togglePreset(p) { activePreset = activePreset === p ? "canvas" : p; tree = PRESETS[activePreset](); rebuild(); },
    openView(v) {
      if (v === "compare") { ctrl.setPreset("review"); return; }
      if (v === "stress") { ctrl.setPreset("stress"); return; }
      if (v === "pareto" || v === "map2d" || v === "map3d") { ctrl.setPreset("trade"); return; }
      tree = mkSplit("h", 0.62, mkPane("canvas"), mkPane(v)); rebuild();
    },
    splitActive(dir, view) { tree = splitNodeById(tree, firstPane(tree).id, dir, view); rebuild(); },
    sync() { if (countPanes(tree) > 1) rebuild(); },
    drawSecondaryCanvases(base) {
      if (lastSyncedSnap !== state.snap) { lastSyncedSnap = state.snap; for (const fn of visualPaneDrawers) fn(); }
      const dpr = window.devicePixelRatio || 1;
      for (const { node, canvas: cv } of secondaryCanvases) {
        const w = cv.clientWidth, h = cv.clientHeight; if (w < 10 || h < 10) continue;
        if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
        const ctx = cv.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderCanvas(ctx, w, h, { ...base, camera: node.camera ?? state.camera, visualMode: node.visualMode ?? false, lens: (node.lensIdx ?? 0) === 1 ? "margin" : "schematic" });
      }
    },
    getPreset: () => activePreset,
  };
  activeWorkspace = ctrl;
  benchLoader = (targets, autoFit = true) => {
    calTargets = targets.map((t) => ({ ...t, operatingOverrides: { ...(t.operatingOverrides ?? {}) } }));
    calResult = autoFit && calTargets.length ? state.engine.calibrate({ targets: calTargets, caseIds: activeCaseStack(state) }) : null;
    ctrl.openView("calibrate");
  };
  state.onResetWorkspace = () => { calTargets = []; calResult = null; boundCache = null; auditCache = null; };
  rebuild();
  return ctrl;
}
