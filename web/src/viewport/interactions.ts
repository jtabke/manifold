import type { Card, Command, EvaluatedSnapshot, FeasibleMap2DResult, MarkupPoint, Rect } from "../engine/generated/index.ts";
import {
  activeTabOf, addCardLine, addCardTab, cardsByTag, LENSES, makeCard,
  muteCards, parseAssignSym, pointInRect, upsertCaseDelta, type AppState,
} from "../state.ts";
import { ACTIONS, runPluginCard } from "../ui/actions.ts";
import { handleCanvasContextMenu, openUnitSwitcher } from "../ui/contextMenu.ts";
import type { HudController } from "../ui/hud.ts";
import { loadBenchTargets, parseBenchCsv } from "../ui/paretoExplorer.ts";
import { parseAnyQuantity, type ScrubLiteral } from "./mathFormat.ts";
import { PLOT_PAD_L, PLOT_PAD_R } from "./overlays.ts";
import { axisSeriesToPlotData, computeCardHeight, LITERAL_SCRUB_RE, parseScrubLiteral, type DraftLinkState, type HitRegion } from "./renderer.ts";
import { MAP2D_PAD, map2DOverlay } from "./viewCards.ts";

type DragMode =
  | { kind: "none" }
  | { kind: "pan"; startScreen: { x: number; y: number } }
  | { kind: "move" | "grab"; startWorld: { x: number; y: number }; origBounds: Map<string, Rect> }
  | { kind: "resize"; cardId: string; startWorld: { x: number; y: number }; orig: Rect }
  | { kind: "marquee" | "crop"; cardId?: string; startWorld: { x: number; y: number } }
  | { kind: "ink"; cardId: string; points: MarkupPoint[] }
  | { kind: "wire" }
  | { kind: "poke"; cardId: string }
  | { kind: "map2dScrub"; cardId: string; rect: Rect; res: FeasibleMap2DResult; x: number; y: number }
  | { kind: "plotScrub"; cardId: string; rect: Rect; isSweep: boolean; currentX: number; minX: number; maxX: number; inputSymbol: string; inputUnit: string; outputLabel: string; outputUnit: string; xs: number[]; ys: number[] }
  | { kind: "scrub"; startScreenX: number; cardId: string; tabId: string; lineIndex: number; lit: ScrubLiteral; currentNum: number };

const CURSOR_BY_KIND: Partial<Record<string, string>> = {
  scrub: "ew-resize", plot: "ew-resize", map2d: "crosshair", outHandle: "crosshair", inHandle: "crosshair", resize: "nwse-resize",
  tab: "pointer", addTab: "pointer", addLine: "pointer", gate: "pointer", count: "pointer", link: "pointer", csvBadge: "pointer",
  runPlugin: "pointer", sankeyUnit: "pointer", valueXray: "pointer", errorRow: "pointer",
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const formatRhs = (val: number, tolOp: string, tolStr: string, unit: string, unitFirst = false) => {
  const u = unit && unit !== "1" ? ` ${unit}` : "", t = tolOp ? ` ${tolOp} ${tolStr}` : "";
  return unitFirst ? `${val}${u}${t}` : `${val}${t}${u}`;
};
const formatLitLine = (p: ScrubLiteral, val: number) =>
  `${p.sym} ${p.op} ${formatRhs(val, p.tolOp, p.tolStr, p.unit, p.unitFirst)}${p.comment ? ` ${p.comment}` : ""}`;
const IS_ERR_LINK = new Set(["error", "cycle", "unit-mismatch", "missing-source"]);

export function initInteractions(state: AppState, hud: HudController): void {
  const { canvas } = state;
  const helpPopover = document.getElementById("help-popover")!;

  let mode: DragMode = { kind: "none" };
  const setMode = (next: DragMode) => { mode = next; state.isDragging = next.kind !== "none"; };
  const cardHeight = (c: Card) => computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id));
  const getTab = (cardId: string, tabId?: string) => state.doc.cards[cardId]?.model?.tabs.find((t) => t.id === tabId);

  const runAction = (id: string) => {
    const act = ACTIONS.find((a) => a.id === id);
    if (act && (!act.when || act.when(state))) act.run(state, hud);
  };

  const topHitRegion = (wx: number, wy: number, pred?: (r: HitRegion) => boolean): HitRegion | undefined => {
    for (let i = state.hitRegions.length - 1; i >= 0; i--) {
      const r = state.hitRegions[i];
      if (pointInRect(wx, wy, r.rect) && (!pred || pred(r))) return r;
    }
    return undefined;
  };

  const startWireDrag = (fromCardId: string, fromSymbol: string, startWorld: { x: number; y: number }, cursorWorld: { x: number; y: number }) => {
    setMode({ kind: "wire" });
    const compat = state.engine.compatiblePorts(fromCardId, fromSymbol);
    const compatibleKeys = new Set(compat.compatible.map((c) => `${c.cardId}:${c.symbol}`));
    const incompatibleMap = new Map(compat.incompatible.map((c) => [`${c.cardId}:${c.symbol}`, c.unit]));
    state.draftLink = {
      fromCardId, fromSymbol, startWorld, cursorWorld, snappedTarget: null,
      sourceUnit: compat.sourceUnit, compatibleKeys, incompatibleMap, mismatchTarget: null,
    };
    state.scheduleDraw();
  };

  const snapshotBounds = (ids: Iterable<string>): Map<string, Rect> => {
    const map = new Map<string, Rect>();
    const ghosts: Rect[] = [];
    for (const id of ids) {
      const c = state.doc.cards[id];
      if (!c) continue;
      map.set(id, { ...c.bounds });
      ghosts.push({ ...c.bounds, height: cardHeight(c) });
    }
    state.dragGhosts = ghosts.length > 0 ? ghosts : null;
    return map;
  };

  const cropImgRect = (cardId: string): Rect | null => {
    const c = state.doc.cards[cardId];
    return c ? { x: c.bounds.x + 2, y: c.bounds.y + 34, width: Math.max(1, c.bounds.width - 4), height: Math.max(1, cardHeight(c) - 36) } : null;
  };

  function hitTestCardInMemory(wx: number, wy: number): string | null {
    const cards = Object.values(state.doc.cards);
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i];
      if (pointInRect(wx, wy, { x: c.bounds.x, y: c.bounds.y, width: c.bounds.width, height: cardHeight(c) })) return c.id;
    }
    return null;
  }

  function convertToLineUnit(val: number, fromUnit: string, toUnit: string, cardId: string, sym: string): number {
    const f = fromUnit.trim() || "1", t = toUnit.trim() || "1";
    if (f === t) return val;
    const ev = state.snap.cards[cardId]?.symbols[sym]?.value;
    const abs = Boolean(ev && "absolute" in ev && ev.absolute) || /^(?:°|deg)[CF]$/.test(f) || /^(?:°|deg)[CF]$/.test(t);
    try { const conv = state.engine.convertQuantity(val, f, t, abs); if (Number.isFinite(conv.value)) return Number(conv.value.toPrecision(5)); }
    catch { /* fall back */ }
    return val;
  }

  function commitLiteralOrOverride(cardId: string, tabId: string, lineIndex: number, sym: string, op: string, rhs: string, comment = ""): void {
    const ac = state.getNonNominalCase();
    if (upsertCaseDelta(state, { overrides: { [`${cardId}.${sym}`]: rhs } }, `Override ${sym}`)) {
      state.showToast(`Override ${sym} = ${rhs}${ac ? ` in ${ac.name}` : ""}`); return;
    }
    const tab = getTab(cardId, tabId);
    if (!tab) return;
    const nextLines = [...tab.lines];
    nextLines[lineIndex] = `${sym} ${op} ${rhs}${comment ? ` ${comment}` : ""}`;
    state.commit([{ op: "patchTabLines", cardId, tabId, lines: nextLines }], `Scrub ${sym}`);
  }

  function openLineEditor(cardId: string, tabId: string, lineIndex: number, rect: Rect): void {
    const card = state.doc.cards[cardId], tab = getTab(cardId, tabId);
    if (!card || !tab) return;
    const origLine = tab.lines[lineIndex] ?? "";
    hud.openTransientInput(rect, origLine, (val) => {
      const trimmed = val.trim(), origP = parseScrubLiteral(origLine), nextP = parseScrubLiteral(trimmed);
      if (state.getNonNominalCase()?.kind.kind === "overlay" && origP && nextP && origP.sym === nextP.sym) {
        commitLiteralOrOverride(card.id, tab.id, lineIndex, nextP.sym, nextP.op, formatRhs(nextP.num, nextP.tolOp, nextP.tolStr, nextP.unit, nextP.unitFirst), nextP.comment);
        return;
      }
      const nextLines = [...tab.lines];
      if (!trimmed) nextLines.splice(lineIndex, 1); else nextLines[lineIndex] = trimmed;
      state.commit([{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: nextLines }], `Edit line on ${card.name}`);
    }, { autocomplete: true });
  }

  function cycleSankeyUnit(cardId: string): void {
    const card = state.doc.cards[cardId];
    if (!card) return;
    const normU = (u?: string) => (u && u !== "1" ? parseAnyQuantity(`1 ${u}`)?.baseUnit ?? u : "");
    const units = new Set<string>(), okIds = new Set(state.snap.links.filter((l) => l.status === "ok").map((l) => l.linkId));
    for (const l of Object.values(state.doc.links)) {
      if (l.muted || l.kind.type !== "flow" || !okIds.has(l.id) || l.from.anchor !== "symbol") continue;
      const v = state.snap.cards[l.from.cardId]?.symbols[l.from.symbol]?.value;
      const u = v && "unit" in v && typeof v.unit === "string" ? normU(v.unit) : "";
      if (u) units.add(u);
    }
    if (units.size < 2) {
      for (const c of Object.values(state.doc.cards)) {
        if (c.muted || c.visual?.type === "view") continue;
        for (const se of Object.values(state.snap.cards[c.id]?.symbols ?? {})) {
          const u = "unit" in se.value && typeof se.value.unit === "string" ? normU(se.value.unit) : "";
          if (u) units.add(u);
        }
      }
    }
    const list = Array.from(units).sort();
    if (list.length < 2) { state.showToast("Sankey: only one unit dimension available"); return; }
    const cur = typeof card.metadata?.unit === "string" ? normU(card.metadata.unit) : "";
    const nextUnit = list[(Math.max(-1, list.indexOf(cur)) + 1) % list.length];
    const incident = Object.values(state.doc.links).filter((l) => l.from.cardId === cardId || l.to.cardId === cardId);
    state.commit([
      { op: "deleteCards", cardIds: [cardId] },
      { op: "addCard", card: { ...card, metadata: { ...(card.metadata ?? {}), unit: nextUnit } } },
      ...incident.map((link) => ({ op: "addLink" as const, link })),
    ], `Sankey unit → ${nextUnit}`);
    state.showToast(`Sankey unit: ${nextUnit}`);
  }

  function pickWireTargetSymbol(targetId: string, dl: DraftLinkState): string {
    if (dl.snappedTarget) return dl.snappedTarget.symbol;
    const card = state.doc.cards[targetId], ce = state.snap.cards[targetId], tab = activeTabOf(card, ce);
    const definedLhs = new Set<string>((tab?.lines ?? []).map(parseAssignSym).filter((s): s is string => Boolean(s)));
    const bound = new Set<string>(ce?.boundSymbols ?? []), compat = new Set<string>(), prefix = `${targetId}:`;
    for (const k of dl.compatibleKeys ?? []) if (k.startsWith(prefix)) compat.add(k.slice(prefix.length));
    for (const r of state.hitRegions) if (r.kind === "inHandle" && r.cardId === targetId && r.symbol && !dl.incompatibleMap?.has(`${targetId}:${r.symbol}`)) compat.add(r.symbol);
    const list = Array.from(compat), unboundRhs = list.filter((s) => !definedLhs.has(s) && !bound.has(s)), anyRhs = list.filter((s) => !definedLhs.has(s));
    const pick = (pool: string[]) => pool.find((s) => s === dl.fromSymbol) ?? pool.find((s) => s.toLowerCase() === dl.fromSymbol.toLowerCase())
      ?? (dl.sourceUnit ? pool.find((s) => card?.model?.symbols[s]?.unit === dl.sourceUnit) : undefined) ?? (pool.length === 1 ? pool[0] : undefined);
    return pick(unboundRhs) ?? unboundRhs[0] ?? pick(anyRhs) ?? dl.fromSymbol;
  }

  function primaryOutputSymbol(cardId: string): string | null {
    const tab = activeTabOf(state.doc.cards[cardId], state.snap.cards[cardId]);
    if (tab) {
      let fallback: string | null = null, derived: string | null = null;
      for (const line of tab.lines) {
        const sym = parseAssignSym(line);
        if (!sym) continue;
        if (!fallback) fallback = sym;
        if (!LITERAL_SCRUB_RE.test(line)) derived = sym;
      }
      if (derived || fallback) return derived ?? fallback;
    }
    const ce = state.snap.cards[cardId];
    return ce ? Object.keys(ce.symbols)[0] ?? null : null;
  }

  function finishScrub(committed: boolean, preBaseline: EvaluatedSnapshot | null): void {
    state.scrubLabel = null;
    setMode({ kind: "none" });
    if (committed && preBaseline) {
      state.baselineSnap = preBaseline;
      state.deltaFadeUntil = performance.now() + 800;
      state.scheduleDraw();
    } else {
      state.baselineSnap = null;
      state.deltaFadeUntil = 0;
      if (!committed) state.refresh();
    }
  }

  function applyPlotScrub(pm: Extract<DragMode, { kind: "plotScrub" }>, worldX: number): void {
    const t = clamp((worldX - (pm.rect.x + PLOT_PAD_L)) / Math.max(1, pm.rect.width - PLOT_PAD_L - PLOT_PAD_R), 0, 1);
    const xVal = Number((pm.minX + t * (pm.maxX - pm.minX)).toPrecision(4));
    pm.currentX = xVal;
    const xUnit = pm.inputUnit && pm.inputUnit !== "1" ? ` ${pm.inputUnit}` : "";
    const yUnit = pm.outputUnit && pm.outputUnit !== "1" ? ` ${pm.outputUnit}` : "";
    if (pm.isSweep) {
      const plot = state.cardPlots.get(pm.cardId);
      if (plot) plot.currentX = xVal;
      state.scrubLabel = `${pm.inputSymbol} = ${xVal}${xUnit}`;
      state.snap = state.engine.previewEvaluate([{ cardId: pm.cardId, symbol: pm.inputSymbol, value: xVal, unit: pm.inputUnit || "1" }]);
      hud.renderHud();
    } else {
      state.plotCursorX.set(pm.cardId, xVal);
      const yVal = pm.ys[clamp(Math.round(t * (pm.xs.length - 1)), 0, pm.xs.length - 1)];
      state.scrubLabel = `${pm.inputSymbol} = ${xVal}${xUnit} → ${pm.outputLabel} = ${Number.isFinite(yVal) ? `${Number(yVal.toPrecision(4))}${yUnit}` : "—"}`;
    }
    state.scheduleDraw();
  }

  function applyMap2DScrub(mm: Extract<DragMode, { kind: "map2dScrub" }>, world: { x: number; y: number }): void {
    const { l, r, t, b } = MAP2D_PAD, n = mm.res.resolution;
    const xLo = mm.res.xValues[0] ?? 0, xHi = mm.res.xValues[n - 1] ?? 1;
    const yLo = mm.res.yValues[0] ?? 0, yHi = mm.res.yValues[n - 1] ?? 1;
    const tx = clamp((world.x - (mm.rect.x + l)) / Math.max(1, mm.rect.width - l - r), 0, 1);
    const ty = 1 - clamp((world.y - (mm.rect.y + t)) / Math.max(1, mm.rect.height - t - b), 0, 1);
    mm.x = Number((xLo + tx * (xHi - xLo)).toPrecision(4));
    mm.y = Number((yLo + ty * (yHi - yLo)).toPrecision(4));
    state.map2dCursors.set(mm.cardId, { x: mm.x, y: mm.y });
    const ov = map2DOverlay(mm.res, mm.x, mm.y);
    state.scrubLabel = ov.summary ?? null;
    state.snap = state.engine.previewCaseOverlay(ov);
    hud.renderHud();
    state.scheduleDraw();
  }

  function clearMoveOverlays(): void {
    setMode({ kind: "none" });
    state.grabAxis = null;
    state.alignGuides = null;
    state.dragGhosts = null;
  }

  function cancelActiveDrag(): void {
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) if (state.doc.cards[id]) state.doc.cards[id].bounds = { ...orig };
    } else if (mode.kind === "resize" && state.doc.cards[mode.cardId]) {
      state.doc.cards[mode.cardId].bounds = { ...mode.orig };
    } else if (mode.kind === "map2dScrub") {
      state.map2dCursors.delete(mode.cardId);
    }
    clearMoveOverlays();
    state.scrubLabel = null;
    state.baselineSnap = null;
    state.deltaFadeUntil = 0;
    state.draftLink = null;
    state.marquee = null;
    state.cropCardId = null;
    state.cropDragRect = null;
    state.refresh();
  }

  function commitMoveDrag(): void {
    const moves: { cardId: string; x: number; y: number; width?: number; height?: number }[] = [];
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) {
        const cur = state.doc.cards[id]?.bounds;
        if (cur && (Math.abs(cur.x - orig.x) > 0.5 || Math.abs(cur.y - orig.y) > 0.5)) {
          moves.push({ cardId: id, x: Math.round(cur.x), y: Math.round(cur.y) });
        }
      }
    } else if (mode.kind === "resize") {
      const cur = state.doc.cards[mode.cardId]?.bounds;
      if (cur && (Math.abs(cur.width - mode.orig.width) > 0.5 || Math.abs(cur.height - mode.orig.height) > 0.5)) {
        moves.push({ cardId: mode.cardId, x: Math.round(cur.x), y: Math.round(cur.y), width: Math.round(cur.width), height: Math.round(cur.height) });
      }
    }
    clearMoveOverlays();
    if (moves.length > 0) state.commit([{ op: "moveCards", moves }], "Move/resize card(s)");
    else state.refresh();
  }

  function runUnitSafeGoalSeek(cardId: string, tabId: string, lineIndex: number): void {
    const card = state.doc.cards[cardId], tab = getTab(cardId, tabId);
    if (!card || !tab) return;
    for (let i = 0; i < tab.lines.length; i++) {
      const p = parseScrubLiteral(tab.lines[i]);
      if (!p || card.model?.symbols[p.sym]?.lock === "sacred") continue;
      const [lo, hi] = p.num > 0 ? [p.num * 0.1, p.num * 4.0] : p.num < 0 ? [p.num * 4.0, p.num * 0.1] : [-10, 10];
      const res = state.engine.solveFor(cardId, lineIndex, cardId, p.sym, lo, hi, p.unit && p.unit !== "1" ? p.unit : undefined);
      const solvedRaw = res.solutionInUnit ?? res.inputValue;
      if (res.converged && Number.isFinite(solvedRaw)) {
        const solved = Number(solvedRaw.toPrecision(4));
        commitLiteralOrOverride(cardId, tabId, i, p.sym, p.op, formatRhs(solved, p.tolOp, p.tolStr, p.unit, p.unitFirst), p.comment);
        state.showToast(`Goal-Seek solved ${p.sym} = ${solved}${p.unit && p.unit !== "1" ? ` ${p.unit}` : ""}`);
        return;
      }
    }
    state.showToast("Goal-Seek: no tunable literal input found on this card");
  }

  function handleHitRegionDown(r: HitRegion, world: { x: number; y: number }, e: PointerEvent): boolean {
    if (r.kind === "bundle" && r.linkIds?.length) {
      state.selectedCardIds.clear(); state.selectedLinkId = null; state.selectedBundleLinkIds = r.linkIds; state.impact = null;
      state.selectionChangedAt = performance.now();
      state.showToast(`Interface ${r.bundleKey ?? ""} (${r.linkIds.length} flow${r.linkIds.length > 1 ? "s" : ""}) · press M to mute`);
      state.scheduleDraw();
      return true;
    }
    if (r.kind === "title" && e.altKey) {
      const card = state.doc.cards[r.cardId];
      if (!card) return false;
      setMode({ kind: "poke", cardId: card.id });
      state.commit([{ op: "setMuted", cardId: card.id, muted: !card.muted }], `N-1 poke ${card.name}`);
      state.showToast(`N-1 Poke: ${card.name} ${!card.muted ? "offline" : "restored"} (release to snap back)`);
      return true;
    }
    if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
      const ids = cardsByTag(state.doc, r.subsystemTag).map((c) => c.id);
      if (ids.length === 0) return false;
      state.selectedLinkId = null; state.selectedBundleLinkIds = null; state.selectedCardIds = new Set(ids); state.impact = null;
      state.selectionChangedAt = performance.now();
      setMode({ kind: "move", startWorld: world, origBounds: snapshotBounds(ids) });
      hud.renderHud(); state.scheduleDraw();
      return true;
    }
    if (r.kind === "resize") {
      const b = state.doc.cards[r.cardId]?.bounds;
      if (b) setMode({ kind: "resize", cardId: r.cardId, startWorld: world, orig: { ...b } });
      return true;
    }
    if (r.kind === "outHandle" && r.symbol) {
      startWireDrag(r.cardId, r.symbol, { x: r.rect.x + 10, y: r.rect.y + 9 }, world);
      return true;
    }
    if (r.kind === "runPlugin") { runPluginCard(state, r.cardId); return true; }
    if (r.kind === "sankeyUnit") { cycleSankeyUnit(r.cardId); return true; }
    if (r.kind === "valueXray" && r.symbol) {
      if (e.shiftKey) { openUnitSwitcher(state, r.cardId, r.symbol, r.lineIndex, e.clientX, e.clientY); return true; }
      const same = state.xrayTarget?.cardId === r.cardId && state.xrayTarget?.symbol === r.symbol;
      state.xrayTarget = same ? null : { cardId: r.cardId, symbol: r.symbol, screenX: e.clientX, screenY: e.clientY };
      state.scheduleDraw(); return true;
    }
    if (r.kind === "errorRow") {
      if (r.lineIndex !== undefined && r.lineIndex >= 0) {
        const tabId = r.tabId ?? activeTabOf(state.doc.cards[r.cardId], state.snap.cards[r.cardId])?.id;
        if (tabId) openLineEditor(r.cardId, tabId, r.lineIndex, r.rect);
      } else if (r.text) state.showToast(r.text, 4500);
      return true;
    }
    if (r.kind === "scrub" && r.tabId && r.lineIndex !== undefined && r.symbol) {
      if (e.shiftKey) { openUnitSwitcher(state, r.cardId, r.symbol, r.lineIndex, e.clientX, e.clientY); return true; }
      const lit = parseScrubLiteral(getTab(r.cardId, r.tabId)?.lines[r.lineIndex] ?? "");
      if (!lit) return false;
      state.baselineSnap = state.snap; state.deltaFadeUntil = 0;
      setMode({ kind: "scrub", startScreenX: e.clientX, cardId: r.cardId, tabId: r.tabId, lineIndex: r.lineIndex, lit, currentNum: lit.num });
      return true;
    }
    if (r.kind === "gate" && r.tabId && r.lineIndex !== undefined) {
      if (state.backSolvePreview?.key === `${r.cardId}:${r.lineIndex}`) { state.applyBackSolvePreview(); return true; }
      const gateEval = state.snap.cards[r.cardId]?.gates.find((g) => g.lineIndex === r.lineIndex);
      if ((!gateEval || !gateEval.pass) && state.previewBackSolve({ gateCardId: r.cardId, gateLineIndex: r.lineIndex })) return true;
      runUnitSafeGoalSeek(r.cardId, r.tabId, r.lineIndex);
      return true;
    }
    if (r.kind === "tab" && r.tabId) {
      if (!upsertCaseDelta(state, { tabSelections: { [r.cardId]: r.tabId } }, `Select tab on ${state.doc.cards[r.cardId]?.name ?? r.cardId}`)) {
        state.commit([{ op: "setActiveTab", cardId: r.cardId, tabId: r.tabId }]);
      }
      return true;
    }
    if ((r.kind as string) === "csvBadge") { hud.openCsvEditor(r.cardId); return true; }
    if (r.kind === "addTab") { addCardTab(state, r.cardId); return true; }
    if (r.kind === "addLine" && r.tabId) { hud.openTransientInput(r.rect, "", (val) => addCardLine(state, r.cardId, r.tabId!, val), { autocomplete: true }); return true; }
    if (r.kind === "count") {
      const card = state.doc.cards[r.cardId];
      if (card) {
        if (e.shiftKey) {
          const ac = state.getNonNominalCase();
          const cur = (ac?.kind.kind === "overlay" ? ac.activeCounts[card.id] : undefined) ?? card.activeCount ?? card.count;
          const next = cur > 0 ? Math.max(0, cur - 1) : card.count;
          const routed = upsertCaseDelta(state, { activeCounts: { [card.id]: next } }, `N-1 ${card.name} (${next}/${card.count}×)`);
          if (!routed) state.commit([{ op: "setCount", cardId: card.id, count: card.count, activeCount: next }], `N-1 ${card.name} (${next}/${card.count}×)`);
          state.showToast(`${card.name}: ${next}/${card.count}× active${routed && ac ? ` in ${ac.name}` : ""}`);
        } else if (e.altKey) {
          const nextCount = card.count + 1;
          const nextActive = card.activeCount !== undefined && card.activeCount !== null ? card.activeCount + 1 : nextCount;
          state.commit([{ op: "setCount", cardId: card.id, count: nextCount, activeCount: nextActive }], `Increment ${card.name} count`);
          state.showToast(`${card.name}: ${nextCount}×`);
        } else {
          hud.openTransientInput(r.rect, String(card.count), (val) => {
            const n = Number(val);
            if (Number.isFinite(n) && n >= 0) state.commit([{ op: "setCount", cardId: card.id, count: n }], `Set count on ${card.name}`);
          });
        }
      }
      return true;
    }
    if (r.kind === "map2d") {
      const cached = state.viewMapCache.get(r.cardId);
      if (!cached) return false;
      const { res } = cached;
      if (
        state.doc.cards[res.xCardId]?.model?.symbols[res.xSymbol]?.lock === "sacred" ||
        state.doc.cards[res.yCardId]?.model?.symbols[res.ySymbol]?.lock === "sacred"
      ) {
        state.showToast("Axis locked (Sacred) — unlock to drag");
        return true;
      }
      state.baselineSnap = state.snap; state.deltaFadeUntil = 0;
      const mm: Extract<DragMode, { kind: "map2dScrub" }> = {
        kind: "map2dScrub", cardId: r.cardId, rect: r.rect, res, x: res.xCurrent, y: res.yCurrent,
      };
      setMode(mm);
      applyMap2DScrub(mm, world);
      return true;
    }
    if (r.kind === "plot") {
      const sweepPlot = state.cardPlots.get(r.cardId);
      const plot = sweepPlot ?? axisSeriesToPlotData(state.doc.cards[r.cardId], state.snap.cards[r.cardId], state.plotCursorX.get(r.cardId));
      if (!plot) return false;
      if (sweepPlot) { state.baselineSnap = state.snap; state.deltaFadeUntil = 0; }
      const pm: Extract<DragMode, { kind: "plotScrub" }> = {
        kind: "plotScrub", cardId: r.cardId, rect: r.rect, isSweep: Boolean(sweepPlot),
        currentX: plot.currentX, minX: plot.minX, maxX: plot.maxX,
        inputSymbol: plot.inputSymbol, inputUnit: plot.inputUnit,
        outputLabel: plot.outputLabel, outputUnit: plot.outputUnit ?? "", xs: plot.xs, ys: plot.ys,
      };
      setMode(pm);
      applyPlotScrub(pm, world.x);
      return true;
    }
    if (r.kind === "link" && r.linkId) {
      state.selectedLinkId = r.linkId; state.selectedCardIds.clear(); state.impact = null;
      state.selectionChangedAt = performance.now();
      state.scheduleDraw();
      return true;
    }
    return false;
  }

  canvas.addEventListener("contextmenu", (e) => {
    if (mode.kind === "grab") { e.preventDefault(); cancelActiveDrag(); return; }
    handleCanvasContextMenu(e, state, hud);
  });

  canvas.addEventListener("pointerdown", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    state.closeAllPopovers();
    document.getElementById("csv-editor-popover")?.remove();

    if (mode.kind === "grab") { if (e.button === 2) cancelActiveDrag(); else commitMoveDrag(); return; }
    if (e.button === 1 || (e.button === 0 && state.activeTool === "pan")) {
      state.cancelCameraAnim();
      setMode({ kind: "pan", startScreen: { x: e.clientX, y: e.clientY } });
      return;
    }
    if (e.button !== 0) return;
    if (state.activeBlueprint) { state.stampBlueprintAt(state.activeBlueprint, world.x, world.y); return; }
    if (state.cropCardId) {
      const ir = cropImgRect(state.cropCardId);
      if (ir) {
        const sx = clamp(world.x, ir.x, ir.x + ir.width), sy = clamp(world.y, ir.y, ir.y + ir.height);
        state.cropDragRect = { x: sx, y: sy, width: 0, height: 0 };
        setMode({ kind: "crop", cardId: state.cropCardId, startWorld: { x: sx, y: sy } });
        state.scheduleDraw();
        return;
      }
      state.cropCardId = null;
    }
    if (state.activeTool === "link") {
      let fromCardId: string | null = null, fromSymbol: string | null = null, startWorld = world;
      const r = topHitRegion(world.x, world.y, (h) => {
        const card = state.doc.cards[h.cardId];
        const sym = (h.kind === "outHandle" || h.kind === "scrub") ? h.symbol
          : h.kind === "line" && h.tabId && h.lineIndex !== undefined ? parseAssignSym(getTab(h.cardId, h.tabId)?.lines[h.lineIndex] ?? "") : undefined;
        if (card && sym) { fromCardId = h.cardId; fromSymbol = sym; startWorld = { x: card.bounds.x + card.bounds.width, y: h.rect.y + 9 }; return true; }
        return false;
      });
      if (!r) {
        const hitId = state.engine.hitTest(world.x, world.y)[0];
        const card = hitId ? state.doc.cards[hitId] : undefined;
        if (card) { fromCardId = hitId; fromSymbol = primaryOutputSymbol(hitId); startWorld = { x: card.bounds.x + card.bounds.width, y: card.bounds.y + card.bounds.height * 0.5 }; }
      }
      if (fromCardId && fromSymbol) { startWireDrag(fromCardId, fromSymbol, startWorld, world); return; }
    }

    if (topHitRegion(world.x, world.y, (r) => handleHitRegionDown(r, world, e))) return;

    const hits = state.engine.hitTest(world.x, world.y);
    if (hits.length > 0) {
      const topId = hits[0];
      state.selectedLinkId = null;
      if (state.inkMode || state.activeTool === "ink") {
        const card = state.doc.cards[topId], b = card.bounds, h = Math.max(1, cardHeight(card));
        setMode({ kind: "ink", cardId: topId, points: [{ u: (world.x - b.x) / b.width, v: (world.y - b.y) / h }] });
        return;
      }
      if (!e.shiftKey && !state.selectedCardIds.has(topId)) state.selectedCardIds.clear();
      state.selectedCardIds.add(topId);
      state.selectionChangedAt = performance.now();
      state.impact = state.selectedCardIds.size === 1 ? state.engine.impactGraph(topId) : null;
      setMode({ kind: "move", startWorld: world, origBounds: snapshotBounds(state.selectedCardIds) });
    } else {
      state.selectedCardIds.clear(); state.selectedLinkId = null; state.selectedBundleLinkIds = null; state.impact = null;
      state.xrayTarget = null;
      state.selectionChangedAt = 0;
      state.marquee = { x: world.x, y: world.y, width: 0, height: 0 };
      setMode({ kind: "marquee", startWorld: world });
    }
    state.scheduleDraw();
  });

  canvas.addEventListener("pointermove", (e) => {
    state.lastMouseScreen = { x: e.clientX, y: e.clientY };
    const world = state.screenToWorld(e.clientX, e.clientY);

    if (state.pieMenu) {
      const dx = e.clientX - state.pieMenu.screenX, dy = e.clientY - state.pieMenu.screenY;
      state.pieMenu.hovered = Math.hypot(dx, dy) < 22 ? null
        : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "margin" : "time")
        : dy < 0 ? "schematic" : "provenance";
      state.scheduleDraw();
      return;
    }
    if (state.activeBlueprint) { state.blueprintCursor = world; canvas.style.cursor = "crosshair"; state.scheduleDraw(); return; }

    if (mode.kind === "none") {
      const nextHover = hitTestCardInMemory(world.x, world.y);
      if (nextHover !== state.hoveredCardId) { state.hoveredCardId = nextHover; state.scheduleDraw(); }
      let cursor = state.cropCardId || state.activeTool === "ink" || state.activeTool === "link"
        ? "crosshair" : state.activeTool === "pan" ? "grab" : "default";
      let nextSubHover: string | null = null, nextBundleHover: string | null = null;
      let nextErr: { text: string; screenX: number; screenY: number } | null = null;
      const r = topHitRegion(world.x, world.y);
      if (r) {
        if (r.kind === "bundle" && r.bundleKey) { nextBundleHover = r.bundleKey; cursor = "pointer"; }
        else if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
          nextSubHover = r.subsystemTag; cursor = r.kind === "subsystemHeader" ? "pointer" : "grab";
        } else {
          if (r.kind === "title" && r.subsystemTag) nextSubHover = r.subsystemTag;
          cursor = CURSOR_BY_KIND[r.kind] ?? cursor;
        }
        if (r.kind === "errorRow") {
          const text = r.text ?? state.snap.cards[r.cardId]?.errors[r.lineIndex ?? -1] ?? "";
          if (text) nextErr = { text, screenX: e.clientX, screenY: e.clientY };
        } else if (r.kind === "link" && r.linkId) {
          const le = state.snap.links.find((l) => l.linkId === r.linkId);
          if (le && IS_ERR_LINK.has(le.status)) nextErr = { text: le.message || `Link ${le.status}`, screenX: e.clientX, screenY: e.clientY };
        }
      }
      const errChanged = (nextErr?.text ?? null) !== (state.hoveredError?.text ?? null)
        || (nextErr !== null && (Math.abs(nextErr.screenX - (state.hoveredError?.screenX ?? 0)) > 2 || Math.abs(nextErr.screenY - (state.hoveredError?.screenY ?? 0)) > 2));
      if (nextSubHover !== state.hoveredSubsystemTag || nextBundleHover !== state.hoveredBundleKey || errChanged) {
        state.hoveredSubsystemTag = nextSubHover; state.hoveredBundleKey = nextBundleHover; state.hoveredError = nextErr; state.scheduleDraw();
      }
      canvas.style.cursor = cursor;

      if (e.altKey && nextHover) {
        const card = state.doc.cards[nextHover];
        const symList = Object.entries(state.snap.cards[nextHover]?.symbols ?? {});
        const sens = symList[0]?.[0] ? state.engine.sensitivity(nextHover, symList[0][0]).slice(0, 3) : [];
        state.probe = {
          worldX: world.x, worldY: world.y, title: card.name,
          lines: symList.slice(0, 4).map(([k, v]) => `${k} = ${v.formatted}`),
          sensitivities: sens.map((s) => ({ label: s.inputSymbol, elasticity: s.elasticity })),
        };
        state.scheduleDraw();
      } else if (state.probe) {
        state.probe = null; state.scheduleDraw();
      }
      return;
    }

    if (mode.kind === "pan") {
      state.camera.x += e.clientX - mode.startScreen.x;
      state.camera.y += e.clientY - mode.startScreen.y;
      mode.startScreen = { x: e.clientX, y: e.clientY };
    } else if (mode.kind === "map2dScrub") {
      applyMap2DScrub(mode, world);
      return;
    } else if (mode.kind === "plotScrub") {
      applyPlotScrub(mode, world.x);
      return;
    } else if (mode.kind === "scrub") {
      const { lit } = mode, scale = Math.abs(lit.num) > 1e-30 ? Math.abs(lit.num) : 1;
      mode.currentNum = Number((lit.num + (e.clientX - mode.startScreenX) * (e.shiftKey ? 0.002 : 0.01) * scale).toPrecision(4));
      state.scrubLabel = `${lit.sym} = ${mode.currentNum} ${lit.unit && lit.unit !== "1" ? lit.unit : ""}`.trim();
      state.snap = state.engine.previewEvaluate([{ cardId: mode.cardId, symbol: lit.sym, value: mode.currentNum, unit: lit.unit || "1" }]);
      hud.renderHud();
    } else if (mode.kind === "wire" && state.draftLink) {
      state.draftLink.cursorWorld = world;
      let bestDist = 28, bestTarget: DraftLinkState["snappedTarget"] = null;
      let bestMismatchDist = 28, bestMismatch: DraftLinkState["mismatchTarget"] = null;
      const incompat = state.draftLink.incompatibleMap;
      for (const r of state.hitRegions) {
        if (r.kind !== "inHandle" || !r.symbol || r.cardId === state.draftLink.fromCardId) continue;
        const px = r.rect.x + 10, py = r.rect.y + 9, d = Math.hypot(world.x - px, world.y - py);
        const badUnit = incompat?.get(`${r.cardId}:${r.symbol}`);
        if (badUnit !== undefined) {
          if (d < bestMismatchDist) { bestMismatchDist = d; bestMismatch = { cardId: r.cardId, symbol: r.symbol, unit: badUnit, point: { x: px, y: py } }; }
        } else if (d < bestDist) {
          bestDist = d; bestTarget = { cardId: r.cardId, symbol: r.symbol, point: { x: px, y: py } };
        }
      }
      state.draftLink.snappedTarget = bestTarget;
      state.draftLink.mismatchTarget = bestTarget ? null : bestMismatch;
    } else if (mode.kind === "resize") {
      const c = state.doc.cards[mode.cardId];
      if (!c) return;
      c.bounds.width = Math.max(180, mode.orig.width + (world.x - mode.startWorld.x));
      c.bounds.height = Math.max(100, mode.orig.height + (world.y - mode.startWorld.y));
    } else if (mode.kind === "move" || mode.kind === "grab") {
      let dx = state.grabAxis?.axis === "y" ? 0 : world.x - mode.startWorld.x;
      let dy = state.grabAxis?.axis === "x" ? 0 : world.y - mode.startWorld.y;
      state.alignGuides = null;
      const firstEntry = mode.origBounds.entries().next().value as [string, Rect] | undefined;
      if (firstEntry) {
        const [, leadOrig] = firstEntry;
        const candX = leadOrig.x + dx, candY = leadOrig.y + dy, SNAP = 6 / state.camera.zoom;
        let snapX: number | undefined, snapY: number | undefined;
        for (const other of Object.values(state.doc.cards)) {
          if (mode.origBounds.has(other.id)) continue;
          if (state.grabAxis?.axis !== "y" && Math.abs(candX - other.bounds.x) < SNAP) { dx = other.bounds.x - leadOrig.x; snapX = other.bounds.x; }
          if (state.grabAxis?.axis !== "x" && Math.abs(candY - other.bounds.y) < SNAP) { dy = other.bounds.y - leadOrig.y; snapY = other.bounds.y; }
        }
        if (snapX !== undefined || snapY !== undefined) state.alignGuides = { x: snapX, y: snapY };
      }
      for (const [id, orig] of mode.origBounds) {
        if (state.doc.cards[id]) { state.doc.cards[id].bounds.x = orig.x + dx; state.doc.cards[id].bounds.y = orig.y + dy; }
      }
    } else if (mode.kind === "marquee" && state.marquee) {
      state.marquee.width = world.x - state.marquee.x;
      state.marquee.height = world.y - state.marquee.y;
    } else if (mode.kind === "crop" && mode.cardId) {
      const ir = cropImgRect(mode.cardId);
      if (!ir) return;
      const cx = clamp(world.x, ir.x, ir.x + ir.width), cy = clamp(world.y, ir.y, ir.y + ir.height);
      state.cropDragRect = { x: Math.min(mode.startWorld.x, cx), y: Math.min(mode.startWorld.y, cy), width: Math.abs(cx - mode.startWorld.x), height: Math.abs(cy - mode.startWorld.y) };
    } else if (mode.kind === "ink") {
      const card = state.doc.cards[mode.cardId], b = card.bounds, h = Math.max(1, cardHeight(card));
      mode.points.push({ u: (world.x - b.x) / b.width, v: (world.y - b.y) / h });
      card.markup = [...card.markup.filter((s) => s.id !== "__draft__"), { id: "__draft__", color: "#dc2626", width: 2.2, points: mode.points }];
    } else return;
    state.scheduleDraw();
  });

  canvas.addEventListener("pointerleave", () => { if (state.hoveredError) { state.hoveredError = null; state.scheduleDraw(); } });

  canvas.addEventListener("pointerup", (e) => {
    if (mode.kind === "grab") return;
    if (mode.kind === "map2dScrub") {
      const preBaseline = state.baselineSnap, { cardId, res, x, y } = mode;
      state.map2dCursors.delete(cardId);
      let committed = false;
      const axes = [[res.xCardId, res.xSymbol, x, res.xUnit], [res.yCardId, res.ySymbol, y, res.yUnit]] as const;
      const activeCase = state.getNonNominalCase();
      if (activeCase?.kind.kind === "overlay") {
        const nextOv: Record<string, string> = {};
        for (const [cid, sym, val, srcU] of axes) {
          const tab = activeTabOf(state.doc.cards[cid], preBaseline?.cards[cid] ?? state.snap.cards[cid]);
          const p = tab?.lines.map(parseScrubLiteral).find((l) => l?.sym === sym);
          nextOv[`${cid}.${sym}`] = p
            ? formatRhs(convertToLineUnit(val, srcU, p.unit, cid, sym), p.tolOp, p.tolStr, p.unit, p.unitFirst)
            : formatRhs(val, "", "", srcU || "1");
        }
        upsertCaseDelta(state, { overrides: nextOv }, `Scrub ${res.xSymbol}, ${res.ySymbol} in ${activeCase.name}`);
        committed = true;
      } else {
        const patched = new Map<string, { cardId: string; tabId: string; lines: string[] }>();
        for (const [cid, sym, val, srcU] of axes) {
          const tab = activeTabOf(state.doc.cards[cid], preBaseline?.cards[cid] ?? state.snap.cards[cid]);
          if (!tab) continue;
          const key = `${cid}::${tab.id}`, entry = patched.get(key) ?? { cardId: cid, tabId: tab.id, lines: [...tab.lines] };
          const idx = entry.lines.findIndex((l) => parseScrubLiteral(l)?.sym === sym);
          if (idx < 0) continue;
          const p = parseScrubLiteral(entry.lines[idx])!;
          entry.lines[idx] = formatLitLine(p, convertToLineUnit(val, srcU, p.unit, cid, sym));
          patched.set(key, entry);
        }
        const cmds: Command[] = [...patched.values()].map((p) => ({ op: "patchTabLines", ...p }));
        if (cmds.length > 0) { state.commit(cmds, `Scrub ${res.xSymbol}, ${res.ySymbol}`); committed = true; }
      }
      finishScrub(committed, preBaseline);
    } else if (mode.kind === "plotScrub" || mode.kind === "scrub") {
      const preBaseline = state.baselineSnap;
      let committed = false;
      if (mode.kind === "plotScrub" && mode.isSweep) {
        const pm = mode, tab = activeTabOf(state.doc.cards[pm.cardId], state.snap.cards[pm.cardId]);
        const idx = tab?.lines.findIndex((l) => parseScrubLiteral(l)?.sym === pm.inputSymbol) ?? -1;
        if (tab && idx >= 0) {
          const p = parseScrubLiteral(tab.lines[idx])!;
          const convVal = convertToLineUnit(pm.currentX, pm.inputUnit, p.unit, pm.cardId, pm.inputSymbol);
          commitLiteralOrOverride(pm.cardId, tab.id, idx, pm.inputSymbol, p.op, formatRhs(convVal, p.tolOp, p.tolStr, p.unit, p.unitFirst), p.comment);
          committed = true;
        }
      } else if (mode.kind === "scrub" && mode.currentNum !== mode.lit.num) {
        const { lit } = mode;
        commitLiteralOrOverride(mode.cardId, mode.tabId, mode.lineIndex, lit.sym, lit.op, formatRhs(mode.currentNum, lit.tolOp, lit.tolStr, lit.unit, lit.unitFirst), lit.comment);
        committed = true;
      }
      finishScrub(committed, preBaseline);
    } else if (mode.kind === "wire" && state.draftLink) {
      const dl = state.draftLink;
      const targetId = dl.snappedTarget?.cardId ?? state.engine.hitTest(dl.cursorWorld.x, dl.cursorWorld.y).find((id) => id !== dl.fromCardId);
      const targetSym = targetId ? pickWireTargetSymbol(targetId, dl) : dl.fromSymbol;
      state.draftLink = null;
      setMode({ kind: "none" });
      if (targetId) {
        const kind = e.shiftKey
          ? { type: "provenance" as const, pinnedRevision: state.doc.revision, intent: "Cited from source" }
          : { type: "flow" as const };
        state.commit([{
          op: "addLink",
          link: { id: "", kind, muted: false, waypoints: [], from: { anchor: "symbol", cardId: dl.fromCardId, symbol: dl.fromSymbol }, to: { anchor: "symbol", cardId: targetId, symbol: targetSym } },
        }], `${e.shiftKey ? "Provenance" : "Link"} ${dl.fromSymbol} -> ${targetSym}`);
      } else state.scheduleDraw();
    } else if (mode.kind === "crop" && mode.cardId) {
      const c = state.doc.cards[mode.cardId], ir = cropImgRect(mode.cardId), r = state.cropDragRect;
      state.cropCardId = null; state.cropDragRect = null; setMode({ kind: "none" });
      if (c && ir && r && r.width >= 4 && r.height >= 4) {
        const u = clamp((r.x - ir.x) / ir.width, 0, 0.95), v = clamp((r.y - ir.y) / ir.height, 0, 0.95);
        const w = clamp(r.width / ir.width, 0.05, 1 - u), h = clamp(r.height / ir.height, 0.05, 1 - v);
        state.commit([
          {
            op: "addCard", alias: "crop_card",
            card: makeCard("", `${c.name} (crop)`, { x: c.bounds.x + c.bounds.width + 28, y: c.bounds.y, width: 220, height: 168 }, null, {
              tags: c.tags.length ? [...c.tags] : ["reference"],
              visual: { type: "crop", sourceCard: c.id, page: 0, rect: [u, v, w, h] },
            }),
          },
          {
            op: "addLink",
            link: {
              id: "", muted: false, waypoints: [],
              from: { anchor: "card", cardId: c.id },
              to: { anchor: "card", cardId: "$crop_card" },
              kind: { type: "provenance", pinnedRevision: state.doc.revision, intent: "Cropped datasheet region" },
            },
          },
        ], `Crop datasheet region from ${c.name}`);
        state.showToast(`Cropped region from ${c.name}`);
      } else state.scheduleDraw();
    } else if (mode.kind === "poke") {
      state.undo(); setMode({ kind: "none" }); state.refresh();
    } else if (mode.kind === "move" || mode.kind === "resize") {
      commitMoveDrag();
    } else if (mode.kind === "marquee" && state.marquee) {
      const { x, y, width, height } = state.marquee;
      state.selectedCardIds = new Set(state.engine.queryRect(x, y, width, height));
      if (state.selectedCardIds.size > 0) state.selectionChangedAt = performance.now();
      state.marquee = null; setMode({ kind: "none" }); state.scheduleDraw();
    } else if (mode.kind === "ink" && mode.points.length >= 2) {
      const { cardId, points } = mode;
      setMode({ kind: "none" });
      state.commit([{ op: "attachMarkup", cardId, strokes: [{ id: `ink-${Date.now()}`, color: "#dc2626", width: 2.2, points }] }], "Attach ink markup");
    } else {
      setMode({ kind: "none" });
    }
  });

  canvas.addEventListener("dblclick", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    for (const r of state.hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;
      if (r.kind === "subsystemHeader" && r.subsystemTag) {
        const oldTag = r.subsystemTag;
        hud.openTransientInput(r.rect, oldTag, (val) => {
          const nextTag = val.trim().toLowerCase();
          if (!nextTag || nextTag === oldTag) return;
          const cmds = cardsByTag(state.doc, oldTag).map((c) => ({ op: "setTags" as const, cardId: c.id, tags: [nextTag, ...c.tags.slice(1)] }));
          if (cmds.length) state.commit(cmds, `Rename subsystem ${oldTag} -> ${nextTag}`);
        });
        return;
      }
      if (r.kind === "subsystem" && r.subsystemTag) {
        const ids = cardsByTag(state.doc, r.subsystemTag).map((c) => c.id);
        if (ids.length) state.fitCameraToCards(ids);
        return;
      }
      if (r.kind === "title") {
        if (state.collapsedParents.has(r.cardId)) { state.toggleCollapseParent(r.cardId); return; }
        const card = state.doc.cards[r.cardId];
        if (card) {
          hud.openTransientInput(r.rect, card.name, (val) => {
            if (val.trim()) state.commit([{ op: "updateCard", cardId: card.id, patch: { name: val.trim() } }], `Rename ${card.name} -> ${val.trim()}`);
          });
        }
        return;
      }
      if (r.kind === "line" && r.tabId && r.lineIndex !== undefined) {
        openLineEditor(r.cardId, r.tabId, r.lineIndex, r.rect);
        return;
      }
    }
    const beforeIds = new Set(Object.keys(state.doc.cards));
    state.commit([{ op: "addCard", card: makeCard("", "Component", { x: world.x - 130, y: world.y - 40 }, ["x = 10"]) }], "Quick-create Card on canvas");
    const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
    if (newId) {
      state.selectCard(newId);
      const nc = state.doc.cards[newId];
      hud.openTransientInput({ x: nc.bounds.x + 8, y: nc.bounds.y + 40, width: nc.bounds.width - 16, height: 22 }, "x = 10", (val) => {
        if (val.trim()) state.commit([{ op: "patchTabLines", cardId: newId, tabId: "default", lines: [val.trim()] }], `Edit equation on ${nc.name}`);
      }, { autocomplete: true });
    }
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    state.cancelCameraAnim();
    if (e.ctrlKey || e.metaKey) {
      const before = state.screenToWorld(e.clientX, e.clientY);
      state.camera.zoom = clamp(state.camera.zoom * Math.exp(-e.deltaY * 0.002), 0.12, 3);
      state.camera.x = e.clientX - before.x * state.camera.zoom;
      state.camera.y = e.clientY - before.y * state.camera.zoom;
      hud.renderHud();
    } else {
      state.camera.x -= e.deltaX;
      state.camera.y -= e.deltaY;
    }
    state.scheduleDraw();
  }, { passive: false });

  canvas.addEventListener("dragover", (e) => e.preventDefault());
  canvas.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const pos = state.screenToWorld(e.clientX, e.clientY);
    if (file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv" || file.type === "application/vnd.ms-excel") {
      const text = await file.text();
      const targets = parseBenchCsv(text, state.doc);
      if (targets && targets.length > 0) {
        loadBenchTargets(targets, true);
        state.showToast(`Loaded ${targets.length} bench targets — fitted to model`);
        return;
      }
      const lines = text.trim().split(/\r?\n/);
      const headers = (lines[0] ?? "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
      const hash = state.engine.putAsset(new TextEncoder().encode(text), "text/csv", file.name);
      const cardName = file.name.replace(/\.csv$/i, "") || "CSV Table";
      state.commit([
        { op: "addCard", alias: "csv_drop", card: makeCard("", cardName, pos, headers.length ? [`rows = ${Math.max(0, lines.length - 1)}`] : [], { tags: ["data"] }) },
        { op: "setCardData", cardId: "$csv_drop", data: { asset: hash, columns: headers.map((name) => ({ name, unit: null })), inlineCsv: text.slice(0, 65000), keyColumn: headers[0] ?? null } },
      ], `Import CSV ${file.name}`);
      state.showToast(`Imported CSV: ${cardName} (${headers.length} cols)`);
      return;
    }
    if (!file.type.startsWith("image/")) return;
    const hash = state.engine.putAsset(new Uint8Array(await file.arrayBuffer()), file.type, file.name);
    const res = state.commit([{
      op: "addCard", alias: "img_drop",
      card: makeCard("", file.name, { x: pos.x, y: pos.y, width: 280, height: 220 }, null, {
        tags: ["reference"], visual: { type: "media", asset: hash, mime: file.type, naturalW: 640, naturalH: 480 },
      }),
    }], `Drop image ${file.name}`);
    const newCardId = res.aliases["img_drop"];
    if (newCardId) { state.selectCard(newCardId); hud.renderHud(); }
    state.showToast("Dropped datasheet — click Crop to extract & cite a region");
  });

  const toggleMuteSelection = () => {
    if (state.selectedBundleLinkIds?.length) {
      const next = !state.selectedBundleLinkIds.every((id) => state.doc.links[id]?.muted);
      state.commit(state.selectedBundleLinkIds.map((linkId) => ({ op: "setLinkMuted" as const, linkId, muted: next })), `${next ? "Mute" : "Restore"} interface bundle`);
    } else if (state.selectedLinkId) {
      state.commit([{ op: "setLinkMuted", linkId: state.selectedLinkId, muted: !state.doc.links[state.selectedLinkId]?.muted }]);
    } else if (state.selectedCardIds.size > 0) {
      muteCards(state, Array.from(state.selectedCardIds));
    } else if (state.hoveredSubsystemTag) {
      const tag = state.hoveredSubsystemTag;
      const ids = cardsByTag(state.doc, tag).map((c) => c.id);
      if (ids.length > 0) state.showToast(`${muteCards(state, ids, `Toggle ${tag.toUpperCase()}`) ? "Shed" : "Restored"} ${tag.toUpperCase()} (${ids.length} modules)`);
    }
  };

  const SIMPLE_KEYS: Record<string, (e: KeyboardEvent) => void> = {
    a: (e) => { e.preventDefault(); hud.openPalette(); },
    v: () => { state.activeTool = "select"; state.inkMode = false; hud.renderHud(); },
    l: () => { state.activeTool = "link"; state.inkMode = false; hud.renderHud(); },
    h: () => { state.activeTool = "pan"; state.inkMode = false; hud.renderHud(); },
    t: () => runAction("cycle-theme"),
    p: () => runAction("toggle-plot"),
    c: () => runAction("toggle-compare"),
    i: () => { state.inkMode = !state.inkMode; state.activeTool = state.inkMode ? "ink" : "select"; hud.renderHud(); },
    m: toggleMuteSelection,
    f: (e) => {
      e.preventDefault();
      const ids = state.selectedCardIds.size > 0 ? Array.from(state.selectedCardIds)
        : state.hoveredSubsystemTag ? cardsByTag(state.doc, state.hoveredSubsystemTag).map((c) => c.id) : [];
      state.fitCameraToCards(ids.length > 0 ? ids : undefined);
    },
    g: (e) => {
      if (state.selectedCardIds.size === 0) return;
      e.preventDefault();
      const fb = state.doc.cards[Array.from(state.selectedCardIds)[0]]?.bounds;
      const startWorld = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
      setMode({ kind: "grab", startWorld, origBounds: snapshotBounds(state.selectedCardIds) });
      state.grabAxis = { axis: "none", originWorld: fb ? { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 } : startWorld };
      state.scheduleDraw();
    },
  };

  window.addEventListener("keydown", (e) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (/^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable)) return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;

    if (e.key === "Escape") {
      const csvPop = document.getElementById("csv-editor-popover");
      const anyPopoverOpen = Boolean(document.querySelector(".popover:not(.hidden), #spawn-palette:not(.hidden)"));
      if (state.activeBlueprint || state.cropCardId) {
        e.preventDefault();
        state.activeBlueprint = null; state.blueprintCursor = null; state.cropCardId = null; state.cropDragRect = null;
        if (mode.kind === "crop") setMode({ kind: "none" });
        state.scheduleDraw();
      } else if (state.backSolvePreview) { e.preventDefault(); state.cancelBackSolvePreview(); }
      else if (mode.kind !== "none") { e.preventDefault(); cancelActiveDrag(); }
      else if (csvPop) { e.preventDefault(); csvPop.remove(); }
      else if (state.xrayTarget) { e.preventDefault(); state.xrayTarget = null; state.scheduleDraw(); }
      else if (anyPopoverOpen) state.closeAllPopovers();
      else if (document.body.classList.contains("presentation-mode")) {
        e.preventDefault(); document.body.classList.remove("presentation-mode"); state.showToast("Exited Review Mode", 1600);
      } else state.closeAllPopovers();
      return;
    }
    if (e.key === "Enter" && state.backSolvePreview && mode.kind === "none") { e.preventDefault(); state.applyBackSolvePreview(); return; }
    if (!mod && !e.altKey && (e.key === "1" || e.key === "2" || e.key === "3") && state.selectedCardIds.size === 1) {
      const [cardId] = state.selectedCardIds;
      const card = state.doc.cards[cardId], tab = card?.model?.tabs[Number(e.key) - 1];
      if (card && tab && (state.snap.cards[cardId]?.activeTab ?? card.model?.activeTab) !== tab.id) {
        e.preventDefault();
        if (!upsertCaseDelta(state, { tabSelections: { [cardId]: tab.id } }, `Switch ${card.name} to ${tab.name}`)) {
          state.commit([{ op: "setActiveTab", cardId, tabId: tab.id }], `Switch ${card.name} to ${tab.name}`);
        }
        state.showToast(`${card.name} → ${tab.name}`);
        return;
      }
    }
    if (mode.kind === "grab") {
      if ((k === "x" || k === "y") && state.grabAxis) { state.grabAxis.axis = state.grabAxis.axis === k ? "none" : k; state.scheduleDraw(); return; }
      if (e.key === "Enter") { e.preventDefault(); commitMoveDrag(); return; }
    }
    if (mod && k === "z") { e.preventDefault(); runAction(e.shiftKey ? "redo" : "undo"); return; }
    if (mod && k === "d") { e.preventDefault(); runAction("duplicate-selected"); return; }
    if (e.altKey && k === "o") { e.preventDefault(); runAction("toggle-outliner"); return; }
    if ((mod && k === "k") || e.key === "/" || (e.shiftKey && k === "a")) { e.preventDefault(); hud.openPalette(); return; }
    if (e.shiftKey && !mod && (k === "l" || (!e.altKey && (k === "b" || k === "f")))) {
      e.preventDefault();
      runAction(k === "l" ? "auto-organize" : k === "b" ? "stamp-blueprint" : "toggle-presentation");
      return;
    }
    if (e.key === "?") { state.togglePopover(helpPopover); return; }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (state.selectedLinkId) {
        const id = state.selectedLinkId; state.selectedLinkId = null;
        state.commit([{ op: "deleteLinks", linkIds: [id] }], "Delete link");
      } else if (state.selectedCardIds.size > 0) {
        const ids = Array.from(state.selectedCardIds); state.selectedCardIds.clear(); state.impact = null;
        state.commit([{ op: "deleteCards", cardIds: ids }], "Delete cards");
      }
      return;
    }
    if (k === "z" && !mod && !e.repeat) {
      state.pieMenu = { screenX: state.lastMouseScreen.x, screenY: state.lastMouseScreen.y, hovered: null };
      state.scheduleDraw();
      return;
    }
    if (e.code === "Space" && !state.blinkActive) {
      e.preventDefault();
      if (state.doc.cases.length < 2) { state.showToast("Add a second Case to use Space Blink Compare", 1800); return; }
      const curId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
      const altCase = state.doc.cases.find((c) => c.id !== curId)?.id;
      if (!altCase) return;
      state.blinkActive = true; state.baselineSnap = state.snap; state.refresh([altCase]);
      return;
    }
    if (!mod && !e.altKey && (!e.shiftKey || !["v", "l", "h"].includes(k))) SIMPLE_KEYS[k]?.(e);
  });

  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "z" && state.pieMenu) {
      state.lensIdx = state.pieMenu.hovered ? LENSES.indexOf(state.pieMenu.hovered) : (state.lensIdx + 1) % LENSES.length;
      state.pieMenu = null; hud.renderHud(); state.scheduleDraw();
      return;
    }
    if (e.code === "Space" && state.blinkActive) {
      state.blinkActive = false; state.baselineSnap = null; state.refresh();
    }
  });

  window.addEventListener("blur", () => {
    if (state.pieMenu) state.pieMenu = null;
    if (state.blinkActive) { state.blinkActive = false; state.baselineSnap = null; state.deltaFadeUntil = 0; state.refresh(); }
    else state.scheduleDraw();
  });
}
