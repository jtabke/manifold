import type { Card, Command, EvaluatedSnapshot, FeasibleMap2DResult, MarkupPoint, Point2D, Provenance, Rect, SketchMark } from "../engine/generated/index.ts";
import {
  activeTabOf, addCardLine, addCardTab, cardsByTag, convertValueToUnit, ERR_LINK_STATUS, LENSES, makeCard,
  muteCards, parseAssignSym, pointInRect, topHitRegion, upsertCaseDelta, type AppState, type InkTool,
} from "../state.ts";
import { ACTIONS, addFeasibleMapCard, addOutputCard, addSankeyCard, runPluginCard } from "../ui/actions.ts";
import { PHYSICS_BLOCKS, spawnPhysicsBlock } from "../ui/shelf.ts";
import { handleCanvasContextMenu, openUnitSwitcher, showContextMenu, type ContextMenuEntry } from "../ui/contextMenu.ts";
import { closeInspector, openCardInspector, openGateActionPopover, openSketchEditPopover } from "../ui/inspector.ts";
import type { HudController } from "../ui/hud.ts";
import { loadBenchTargets, parseBenchCsv } from "../ui/workspace.ts";
import {
  clamp, formatLiteralRhs, LITERAL_SCRUB_RE, parseAnyQuantity, parseScrubLiteral, patchAssignmentLine, type ScrubLiteral,
} from "./mathFormat.ts";
import { PIE_WEDGES, PLOT_PAD_L, PLOT_PAD_R, playGameTone, type PieActionId } from "./overlays.ts";
import { axisSeriesToPlotData, computeCardHeight, type DraftLinkState, type HitRegion } from "./renderer.ts";
import { MAP2D_PAD, map2DOverlay } from "./viewCards.ts";

type DragMode =
  | { kind: "none" }
  | { kind: "pan"; startScreen: { x: number; y: number } }
  | { kind: "move" | "grab"; startWorld: { x: number; y: number }; origBounds: Map<string, Rect> }
  | { kind: "resize"; cardId: string; startWorld: { x: number; y: number }; orig: Rect }
  | { kind: "marquee" | "crop"; cardId?: string; startWorld: { x: number; y: number } }
  | { kind: "ink"; cardId: string; tool: Exclude<InkTool, "eraser" | "text">; points: MarkupPoint[] }
  | { kind: "canvasInk"; tool: Exclude<InkTool, "eraser" | "text">; points: Point2D[] }
  | { kind: "erase" }
  | { kind: "wire" }
  | { kind: "poke"; cardId: string }
  | { kind: "lift"; cardId: string; gateKey: string }
  | { kind: "map2dScrub"; cardId: string; rect: Rect; res: FeasibleMap2DResult; x: number; y: number }
  | { kind: "map3dOrbit"; cardId: string; startScreen: { x: number; y: number }; startYaw: number; startPitch: number }
  | { kind: "plotScrub"; cardId: string; rect: Rect; isSweep: boolean; currentX: number; minX: number; maxX: number; inputSymbol: string; inputUnit: string; outputLabel: string; outputUnit: string; xs: number[]; ys: number[] }
  | { kind: "scrub"; startScreenX: number; startScreenY?: number; vertical?: boolean; cardId: string; tabId: string; lineIndex: number; lit: ScrubLiteral; currentNum: number };

const CURSOR_BY_KIND: Partial<Record<string, string>> = {
  scrub: "ew-resize", sketchHandle: "ew-resize", plot: "ew-resize", map2d: "crosshair", mapWall: "pointer", map3d: "grab", mapAxes: "pointer", outHandle: "crosshair", inHandle: "crosshair", resize: "nwse-resize",
  tab: "pointer", addTab: "pointer", addLine: "pointer", gate: "pointer", count: "pointer", link: "pointer", csvBadge: "pointer",
  runPlugin: "pointer", sankeyUnit: "pointer", valueXray: "pointer", errorRow: "pointer", extrude: "pointer", toggleFx: "pointer", unitPip: "pointer", artboardFocus: "pointer", artboardFork: "pointer",
};

export function initInteractions(state: AppState, hud: HudController): void {
  const { canvas } = state;
  const helpPopover = document.getElementById("help-popover")!;
  let mode: DragMode = { kind: "none" };
  const setMode = (next: DragMode) => { mode = next; state.isDragging = next.kind !== "none"; };
  const cardHeight = (c: Card) => computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id));
  const getTab = (cardId: string, tabId?: string) => state.doc.cards[cardId]?.model?.tabs.find((t) => t.id === tabId);
  const runAction = (id: string) => { const act = ACTIONS.find((a) => a.id === id); if (act && (!act.when || act.when(state))) act.run(state, hud); };
  const topHit = (wx: number, wy: number, pred?: (r: HitRegion) => boolean) => topHitRegion(state.hitRegions, wx, wy, pred);
  const gateOfHit = (r: HitRegion) => {
    const ref = r.kind === "mapWall" ? state.viewMapCache.get(r.cardId)?.res.gates[r.gateIndex ?? -1] : undefined, cardId = ref?.cardId ?? r.cardId;
    const gate = r.kind === "gate" || ref ? state.snap.cards[cardId]?.gates.find((g) => g.lineIndex === (ref ? ref.lineIndex : r.lineIndex)) : undefined;
    return gate?.gateKey ? { cardId, gate, gateKey: gate.gateKey } : null;
  };
  const startWireDrag = (fromCardId: string, fromSymbol: string, startWorld: { x: number; y: number }, cursorWorld: { x: number; y: number }) => {
    setMode({ kind: "wire" });
    const compat = state.engine.compatiblePorts(fromCardId, fromSymbol);
    state.draftLink = {
      fromCardId, fromSymbol, startWorld, cursorWorld, snappedTarget: null, sourceUnit: compat.sourceUnit,
      compatibleKeys: new Set(compat.compatible.map((c) => `${c.cardId}:${c.symbol}`)),
      incompatibleMap: new Map(compat.incompatible.map((c) => [`${c.cardId}:${c.symbol}`, c.unit])),
      mismatchTarget: null,
    };
    state.scheduleDraw();
  };
  const snapshotBounds = (ids: Iterable<string>): Map<string, Rect> => {
    const map = new Map<string, Rect>(), ghosts: Rect[] = [];
    for (const id of ids) {
      const c = state.doc.cards[id];
      if (!c) continue;
      map.set(id, { ...c.bounds });
      ghosts.push({ ...c.bounds, height: cardHeight(c) });
    }
    state.dragGhosts = ghosts.length ? ghosts : null;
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
  function commitLiteralLine(cardId: string, tabId: string, lineIndex: number, newVal: number, srcUnit?: string): void {
    const tab = getTab(cardId, tabId);
    const rawLine = tab?.lines[lineIndex];
    const lit = rawLine ? parseScrubLiteral(rawLine) : null;
    if (!tab || !rawLine || !lit) return;
    const val = srcUnit ? convertValueToUnit(state, newVal, srcUnit, lit.unit, cardId, lit.sym) : newVal;
    const rhs = formatLiteralRhs(val, lit.tolOp, lit.tolStr, lit.unit, lit.unitFirst);
    const ac = state.getOverlayCase();
    if (upsertCaseDelta(state, { overrides: { [`${cardId}.${lit.sym}`]: rhs } }, `Override ${lit.sym}`)) {
      state.showToast(`Override ${lit.sym} = ${rhs}${ac ? ` in ${ac.name}` : ""}`); return;
    }
    const patched = patchAssignmentLine(rawLine, val);
    if (!patched) return;
    const nextLines = [...tab.lines];
    nextLines[lineIndex] = patched;
    state.commit([{ op: "patchTabLines", cardId, tabId, lines: nextLines }], `Scrub ${lit.sym}`);
  }
  function openLineEditor(cardId: string, tabId: string, lineIndex: number, rect: Rect): void {
    const card = state.doc.cards[cardId], tab = getTab(cardId, tabId);
    if (!card || !tab) return;
    const origLine = tab.lines[lineIndex] ?? "", ac = state.getOverlayCase();
    if (!ac || !parseScrubLiteral(origLine)) { hud.openEquationFlow(cardId, tabId, lineIndex); return; }
    hud.openTransientInput(rect, origLine, (val) => {
      const trimmed = val.trim().replaceAll("+-", "±"), origP = parseScrubLiteral(origLine), nextP = parseScrubLiteral(trimmed);
      if (origP && nextP && origP.sym === nextP.sym) {
        const rhs = formatLiteralRhs(nextP.num, nextP.tolOp, nextP.tolStr, nextP.unit, nextP.unitFirst);
        upsertCaseDelta(state, { overrides: { [`${card.id}.${nextP.sym}`]: rhs } }, `Override ${nextP.sym}`);
        state.showToast(`Override ${nextP.sym} = ${rhs} in ${ac.name}`);
        return;
      }
      const nextLines = [...tab.lines];
      if (!trimmed) nextLines.splice(lineIndex, 1); else nextLines[lineIndex] = trimmed;
      state.commit([{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: nextLines }], `Edit line on ${card.name}`);
    }, { autocomplete: true, cardId });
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
    state.scrubLabel = null; setMode({ kind: "none" });
    if (committed && preBaseline) { state.baselineSnap = preBaseline; state.deltaFadeUntil = performance.now() + 800; state.scheduleDraw(); }
    else { state.baselineSnap = null; state.deltaFadeUntil = 0; if (!committed) state.refresh(); }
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
    const xLo = mm.res.xValues[0] ?? 0, xHi = mm.res.xValues[n - 1] ?? 1, yLo = mm.res.yValues[0] ?? 0, yHi = mm.res.yValues[n - 1] ?? 1;
    const tx = clamp((world.x - (mm.rect.x + l)) / Math.max(1, mm.rect.width - l - r), 0, 1);
    const ty = 1 - clamp((world.y - (mm.rect.y + t)) / Math.max(1, mm.rect.height - t - b), 0, 1);
    mm.x = Number((xLo + tx * (xHi - xLo)).toPrecision(4)); mm.y = Number((yLo + ty * (yHi - yLo)).toPrecision(4));
    state.map2dCursors.set(mm.cardId, { x: mm.x, y: mm.y });
    const ov = map2DOverlay(mm.res, mm.x, mm.y);
    state.scrubLabel = ov.summary ?? null; state.snap = state.engine.previewCaseOverlay(ov);
    hud.renderHud(); state.scheduleDraw();
  }
  const clearMoveOverlays = () => { setMode({ kind: "none" }); state.grabAxis = null; state.alignGuides = null; state.dragGhosts = null; };
  function cancelActiveDrag(): void {
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) if (state.doc.cards[id]) state.doc.cards[id].bounds = { ...orig };
    } else if (mode.kind === "resize" && state.doc.cards[mode.cardId]) {
      state.doc.cards[mode.cardId].bounds = { ...mode.orig };
    } else if (mode.kind === "map2dScrub") {
      state.map2dCursors.delete(mode.cardId);
    } else if (mode.kind === "lift") {
      if (state.liftedBaseSnap) state.snap = state.liftedBaseSnap;
      state.liftedGate = null; state.liftedBaseSnap = null; state.syncViewCards();
    }
    clearMoveOverlays();
    state.scrubLabel = null; state.baselineSnap = null; state.deltaFadeUntil = 0;
    state.draftLink = null; state.draftInk = null; state.marquee = null; state.cropCardId = null; state.cropDragRect = null;
    state.refresh();
  }
  function shapeToCardMarkup(tool: Exclude<InkTool, "eraser">, pts: MarkupPoint[]): MarkupPoint[] {
    if (tool === "pen" || pts.length < 2) return pts;
    const a = pts[0], b = pts[pts.length - 1];
    if (tool === "line") return [a, b];
    if (tool === "rect") return [a, { u: b.u, v: a.v }, b, { u: a.u, v: b.v }, a];
    const cu = (a.u + b.u) / 2, cv = (a.v + b.v) / 2, ru = Math.abs(b.u - a.u) / 2, rv = Math.abs(b.v - a.v) / 2;
    return Array.from({ length: 25 }, (_, i) => { const th = (i / 24) * Math.PI * 2; return { u: cu + Math.cos(th) * ru, v: cv + Math.sin(th) * rv }; });
  }
  function remapMark(m: SketchMark, o: Rect, n: Rect): SketchMark {
    const rx = (u: number | string) => typeof u === "number" ? (o.x + u * o.width - n.x) / n.width : u;
    const ry = (v: number | string) => typeof v === "number" ? (o.y + v * o.height - n.y) / n.height : v;
    const rw = (w: number | string) => typeof w === "number" ? (w * o.width) / n.width : w;
    const rh = (h: number | string) => typeof h === "number" ? (h * o.height) / n.height : h;
    if (m.shape === "pen") return { ...m, points: m.points.map((p) => ({ u: rx(p.u) as number, v: ry(p.v) as number })) };
    if (m.shape === "line") return { ...m, u1: rx(m.u1), v1: ry(m.v1), u2: rx(m.u2), v2: ry(m.v2) };
    if (m.shape === "rect") return { ...m, u: rx(m.u), v: ry(m.v), w: rw(m.w), h: rh(m.h) };
    if (m.shape === "circle") return { ...m, cu: rx(m.cu), cv: ry(m.cv), r: rw(m.r) };
    if (m.shape === "text") return { ...m, u: rx(m.u), v: ry(m.v) };
    return m;
  }
  function commitCanvasInk(tool: Exclude<InkTool, "eraser">, pts: Point2D[]): void {
    if (pts.length < 2) return;
    const p0 = pts[0], p1 = pts[pts.length - 1], pad = Math.max(10, state.inkWidth * 3);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    if (tool === "circle") {
      const cx = (p0.x + p1.x) / 2, cy = (p0.y + p1.y) / 2, rad = Math.hypot(p1.x - p0.x, p1.y - p0.y) / 2;
      minX = cx - rad; maxX = cx + rad; minY = cy - rad; maxY = cy + rad;
    } else {
      for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    }
    if (maxX - minX < 2 && maxY - minY < 2) return;
    const rawBox: Rect = { x: Math.round(minX - pad), y: Math.round(minY - pad), width: Math.max(24, Math.round(maxX - minX + pad * 2)), height: Math.max(24, Math.round(maxY - minY + pad * 2)) };
    const makeMark = (b: Rect): SketchMark => {
      const nu = (x: number) => (x - b.x) / b.width, nv = (y: number) => (y - b.y) / b.height;
      if (tool === "pen") return { shape: "pen", color: state.inkColor, width: state.inkWidth, points: pts.map((p) => ({ u: nu(p.x), v: nv(p.y) })) };
      if (tool === "line") return { shape: "line", color: state.inkColor, width: state.inkWidth, u1: nu(p0.x), v1: nv(p0.y), u2: nu(p1.x), v2: nv(p1.y), arrow: "none", dashed: false };
      if (tool === "rect") return { shape: "rect", color: state.inkColor, width: state.inkWidth, u: nu(Math.min(p0.x, p1.x)), v: nv(Math.min(p0.y, p1.y)), w: Math.abs(p1.x - p0.x) / b.width, h: Math.abs(p1.y - p0.y) / b.height, dashed: false };
      return { shape: "circle", color: state.inkColor, width: state.inkWidth, cu: nu((p0.x + p1.x) / 2), cv: nv((p0.y + p1.y) / 2), r: Math.hypot(p1.x - p0.x, p1.y - p0.y) / (2 * Math.max(b.width, b.height)), dashed: false };
    };
    // Merge into an existing pure non-parametric Sketch card if this stroke overlaps or is within 24px
    const overlap = Object.values(state.doc.cards).find((c) => {
      if (c.visual?.type !== "sketch" || c.model !== null || c.visual.frame || c.visual.modifiers?.length || state.snap.cards[c.id]?.sketch) return false;
      const b = c.bounds, m = 24;
      return rawBox.x <= b.x + b.width + m && rawBox.x + rawBox.width >= b.x - m && rawBox.y <= b.y + b.height + m && rawBox.y + rawBox.height >= b.y - m;
    });
    if (overlap && overlap.visual?.type === "sketch") {
      const ob = overlap.bounds;
      const nx = Math.min(ob.x, rawBox.x), ny = Math.min(ob.y, rawBox.y);
      const nb: Rect = { x: nx, y: ny, width: Math.max(ob.x + ob.width, rawBox.x + rawBox.width) - nx, height: Math.max(ob.y + ob.height, rawBox.y + rawBox.height) - ny };
      const marks = [...overlap.visual.marks.map((m) => remapMark(m, ob, nb)), makeMark(nb)];
      state.commit([{ op: "updateCard", cardId: overlap.id, patch: { bounds: nb, visual: { type: "sketch", marks } } }], "Draw on sketch");
    } else {
      const card = makeCard("", "Sketch", rawBox, null, { tags: ["sketch"], visual: { type: "sketch", marks: [makeMark(rawBox)] } });
      state.commit([{ op: "addCard", card }], "Freehand sketch on canvas");
    }
  }
  function eraseAtWorld(wx: number, wy: number): void {
    const r = 14 / state.camera.zoom;
    for (const card of Object.values(state.doc.cards)) {
      const b = card.bounds, h = Math.max(1, cardHeight(card));
      if (wx < b.x - r || wx > b.x + b.width + r || wy < b.y - r || wy > b.y + h + r) continue;
      if (card.visual?.type === "sketch" && !card.model) {
        state.commit([{ op: "deleteCards", cardIds: [card.id] }], "Erase sketch");
        return;
      }
      if (card.markup.length > 0) {
        state.commit([{ op: "clearMarkup", cardId: card.id }], `Clear ink on ${card.name}`);
        return;
      }
    }
  }
  function commitMoveDrag(): void {
    const moves: { cardId: string; x: number; y: number; width?: number; height?: number }[] = [];
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) {
        const cur = state.doc.cards[id]?.bounds;
        if (cur && (Math.abs(cur.x - orig.x) > 0.5 || Math.abs(cur.y - orig.y) > 0.5)) moves.push({ cardId: id, x: Math.round(cur.x), y: Math.round(cur.y) });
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
        commitLiteralLine(cardId, tabId, i, solved);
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
    if ((r.kind === "gate" || r.kind === "mapWall") && e.altKey) {
      const hit = gateOfHit(r);
      if (!hit) return false;
      const { cardId, gate, gateKey } = hit;
      state.liftedGate = { cardId, gateKey, raw: gate.raw };
      state.liftedBaseSnap = state.snap;
      state.snap = state.engine.previewCaseOverlay({ summary: `Lift ${gate.raw}`, mutedGates: { [cardId]: [gateKey] } });
      state.syncViewCards();
      setMode({ kind: "lift", cardId, gateKey });
      playGameTone("tick");
      state.showToast(`Lifted wall: ${gate.raw} (release to snap back)`);
      hud.renderHud(); state.scheduleDraw();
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
    if (r.kind === "extrude") {
      const src = state.doc.cards[r.cardId], outSym = primaryOutputSymbol(r.cardId);
      if (!src) return false;
      const nx = src.bounds.x + src.bounds.width + 68, ny = src.bounds.y;
      const nextCard = makeCard("", "Stage", { x: nx, y: ny, width: 264 }, [outSym ? `out = ${outSym}` : "x = 10"], { tags: src.tags.length ? [...src.tags] : ["scratch"] });
      const cmds: Command[] = [{ op: "addCard", alias: "ext_card", card: nextCard }];
      if (outSym) cmds.push({ op: "addLink", link: { id: "", kind: { type: "flow" }, muted: false, waypoints: [], from: { anchor: "symbol", cardId: src.id, symbol: outSym }, to: { anchor: "symbol", cardId: "$ext_card", symbol: outSym } } });
      const newId = state.commit(cmds, `Extrude stage from ${src.name}`).aliases["ext_card"];
      if (newId) hud.startNewCardFlow(newId);
      return true;
    }
    if (r.kind === "outHandle" && r.symbol) {
      startWireDrag(r.cardId, r.symbol, { x: r.rect.x + 10, y: r.rect.y + 9 }, world);
      return true;
    }
    if (r.kind === "inHandle" && r.symbol) {
      const targetSym = r.symbol, targetCardId = r.cardId;
      const cands: Array<{ cardId: string; cardName: string; symbol: string; formatted: string; exact: boolean }> = [];
      for (const c of Object.values(state.doc.cards)) {
        if (c.id === targetCardId || !c.model) continue;
        const ce = state.snap.cards[c.id];
        for (const [sym, se] of Object.entries(ce?.symbols ?? {})) {
          cands.push({ cardId: c.id, cardName: c.name, symbol: sym, formatted: se.formatted, exact: sym === targetSym || sym.toLowerCase() === targetSym.toLowerCase() });
        }
      }
      cands.sort((a, b) => Number(b.exact) - Number(a.exact) || a.cardName.localeCompare(b.cardName) || a.symbol.localeCompare(b.symbol));
      const bySym = new Map<string, typeof cands>();
      for (const cand of cands) (bySym.get(cand.symbol) ?? bySym.set(cand.symbol, []).get(cand.symbol)!).push(cand);
      const busGroups = Array.from(bySym.entries()).filter(([, list]) => list.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 3);
      const entries: ContextMenuEntry[] = [
        { kind: "header", text: "WIRE INPUT · ", sym: targetSym },
        ...busGroups.map(([sym, list]) => ({
          kind: "item" as const,
          label: `Wire All ${sym} (${list.length} cards → Bus Sum)`,
          onClick: () => {
            const curMeta = state.doc.cards[targetCardId]?.model?.symbols[targetSym] ?? { scaleBy: "none" as const, lock: "tunable" as const, role: "design" as const };
            state.commit([
              { op: "setSymbolMeta", cardId: targetCardId, symbol: targetSym, meta: { ...curMeta, busOp: "sum" } },
              ...list.map((cand) => ({ op: "addLink" as const, link: { id: "", kind: { type: "flow" as const }, muted: false, waypoints: [], from: { anchor: "symbol" as const, cardId: cand.cardId, symbol: cand.symbol }, to: { anchor: "symbol" as const, cardId: targetCardId, symbol: targetSym } } })),
            ], `Bus-wire ${list.length}× ${sym} → ${targetSym}`);
            state.showToast(`Wired ${list.length}× ${sym} into ${targetSym} (Bus Sum)`);
          },
        })),
        ...(busGroups.length ? ["sep" as const] : []),
        ...(cands.length ? cands.slice(0, 12).map((cand) => ({
          kind: "item" as const,
          label: `${cand.cardName.split(" ").slice(0, 2).join(" ")} · ${cand.symbol}`,
          shortcut: cand.formatted,
          onClick: () => {
            state.commit([{ op: "addLink", link: { id: "", kind: { type: "flow" }, muted: false, waypoints: [], from: { anchor: "symbol", cardId: cand.cardId, symbol: cand.symbol }, to: { anchor: "symbol", cardId: targetCardId, symbol: targetSym } } }], `Wire ${cand.symbol} → ${targetSym}`);
            state.showToast(`Wired ${cand.cardName}.${cand.symbol} → ${targetSym}`);
          },
        })) : [{ kind: "item" as const, label: "No upstream symbols yet — add a Card first" }]),
      ];
      showContextMenu(state, e.clientX, e.clientY, entries);
      return true;
    }
    if (r.kind === "unitPip" && r.lineIndex !== undefined) {
      const card = state.doc.cards[r.cardId];
      if (!card) return false;
      const ac = state.getOverlayCase(), cur = ac?.activeCounts[card.id] ?? card.activeCount ?? card.count;
      const next = r.lineIndex < cur ? r.lineIndex : r.lineIndex + 1;
      playGameTone("tick");
      if (!upsertCaseDelta(state, { activeCounts: { [card.id]: next } }, `Units ${card.name} ${next}/${card.count}×`)) {
        state.commit([{ op: "setCount", cardId: card.id, count: card.count, activeCount: next }], `Units ${card.name} ${next}/${card.count}×`);
      }
      state.showToast(`${card.name}: ${next}/${card.count}× units online`);
      return true;
    }
    if (r.kind === "artboardFork") {
      const src = state.doc.cases.find((c) => c.id === r.cardId);
      const id = `concept-${state.doc.cases.length + 1}`, name = `Concept ${state.doc.cases.length + 1}`;
      const base = src ? { ...JSON.parse(JSON.stringify(src)), id, name, status: "draft" as const } : { id, name, status: "draft" as const, kind: { kind: "overlay" as const }, overrides: {}, tabSelections: {}, mutedCards: [], activeCounts: {}, addedCards: [], addedLinks: [] };
      state.commit([{ op: "upsertCase", case: base }, { op: "setActiveCases", caseIds: [id] }], `Fork ${name}`);
      state.fitCameraToCards(); state.showToast(`Forked ${name} on the canvas`); return true;
    }
    if (r.kind === "artboardFocus") {
      state.conceptBoardMode = false;
      if (state.snap.activeCases[0] !== r.cardId) state.commit([{ op: "setActiveCases", caseIds: [r.cardId] }]);
      else { hud.renderHud(); state.scheduleDraw(); }
      state.fitCameraToCards(); return true;
    }
    if (r.kind === "toggleFx") {
      if (state.expandedMathCards.has(r.cardId)) state.expandedMathCards.delete(r.cardId);
      else state.expandedMathCards.add(r.cardId);
      state.scheduleDraw(); return true;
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
    if (r.kind === "sketchHandle" && r.handle) {
      const h = r.handle, tc = state.doc.cards[h.cardId], tab = tc ? activeTabOf(tc, state.snap.cards[h.cardId]) : undefined;
      if (!tc || !tab) return false;
      const li = tab.lines.findIndex((l) => parseAssignSym(l) === h.symbol && parseScrubLiteral(l));
      const lit = li >= 0 ? parseScrubLiteral(tab.lines[li]) : null;
      if (!lit) return false;
      state.baselineSnap = state.snap; state.deltaFadeUntil = 0;
      setMode({ kind: "scrub", startScreenX: e.clientX, startScreenY: e.clientY, vertical: h.axis === "y", cardId: tc.id, tabId: tab.id, lineIndex: li, lit, currentNum: lit.num });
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
      openGateActionPopover(state, r.cardId, r.lineIndex, e.clientX, e.clientY, () => runUnitSafeGoalSeek(r.cardId, r.tabId!, r.lineIndex!));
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
    if (r.kind === "addLine" && r.tabId) { hud.openEquationFlow(r.cardId, r.tabId, "new"); return true; }
    if (r.kind === "count") {
      const card = state.doc.cards[r.cardId];
      if (card) {
        if (e.shiftKey) {
          const ac = state.getOverlayCase();
          const cur = (ac?.activeCounts[card.id]) ?? card.activeCount ?? card.count;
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
          openCardInspector(state, card.id, { x: e.clientX - 60, y: e.clientY + 10 });
        }
      }
      return true;
    }
    if (r.kind === "mapAxes") {
      const card = state.doc.cards[r.cardId]; if (card?.visual?.type !== "view") return false;
      const vk = card.visual.viewKind;
      if (vk.kind === "feasibleMap2D") {
        const res = state.viewMapCache.get(r.cardId)?.res, knobs = res?.availableKnobs ?? [];
        if (knobs.length < 3) { state.showToast("Need ≥3 tunable knobs to cycle 2D axes"); return true; }
        const xi = Math.max(0, knobs.findIndex((k) => k.cardId === res!.xCardId && k.symbol === res!.xSymbol)), yi = Math.max(0, knobs.findIndex((k) => k.cardId === res!.yCardId && k.symbol === res!.ySymbol));
        let ny = (yi + 1) % knobs.length, nx = xi; if (ny === nx) { nx = (xi + 1) % knobs.length; ny = (nx + 1) % knobs.length; }
        const kx = knobs[nx], ky = knobs[ny];
        state.commit([{ op: "updateCard", cardId: r.cardId, patch: { name: `2D Map: ${kx.symbol} × ${ky.symbol}`, visual: { type: "view", viewKind: { kind: "feasibleMap2D", xCard: kx.cardId, xSymbol: kx.symbol, yCard: ky.cardId, ySymbol: ky.symbol } } } }], "Cycle 2D map axes");
        playGameTone("tick"); state.showToast(`2D Axes → ${kx.symbol} × ${ky.symbol}`);
      } else if (vk.kind === "feasibleMap3D") {
        const res = state.viewMap3DCache.get(r.cardId)?.res, knobs = res?.availableKnobs ?? [];
        if (knobs.length < 4) { state.showToast("Need ≥4 tunable knobs to cycle 3D axes"); return true; }
        const xi = Math.max(0, knobs.findIndex((k) => k.cardId === res!.xCardId && k.symbol === res!.xSymbol));
        const kx = knobs[(xi + 1) % knobs.length], ky = knobs[(xi + 2) % knobs.length], kz = knobs[(xi + 3) % knobs.length];
        state.commit([{ op: "updateCard", cardId: r.cardId, patch: { name: `3D Volume: ${kx.symbol} × ${ky.symbol} × ${kz.symbol}`, visual: { type: "view", viewKind: { kind: "feasibleMap3D", xCard: kx.cardId, xSymbol: kx.symbol, yCard: ky.cardId, ySymbol: ky.symbol, zCard: kz.cardId, zSymbol: kz.symbol } } } }], "Cycle 3D volume axes");
        playGameTone("tick"); state.showToast(`3D Axes → ${kx.symbol} × ${ky.symbol} × ${kz.symbol}`);
      }
      return true;
    }
    if (r.kind === "map3d") {
      const ang = state.map3dAngles.get(r.cardId) ?? { yaw: -0.62, pitch: 0.44 };
      setMode({ kind: "map3dOrbit", cardId: r.cardId, startScreen: { x: e.clientX, y: e.clientY }, startYaw: ang.yaw, startPitch: ang.pitch });
      return true;
    }
    if (r.kind === "map2d") {
      const cached = state.viewMapCache.get(r.cardId);
      if (!cached) return false;
      const { res } = cached;
      if (state.doc.cards[res.xCardId]?.model?.symbols[res.xSymbol]?.lock === "sacred" || state.doc.cards[res.yCardId]?.model?.symbols[res.ySymbol]?.lock === "sacred") {
        state.showToast("Axis locked (Sacred) — unlock to drag"); return true;
      }
      state.baselineSnap = state.snap; state.deltaFadeUntil = 0;
      const mm: Extract<DragMode, { kind: "map2dScrub" }> = { kind: "map2dScrub", cardId: r.cardId, rect: r.rect, res, x: res.xCurrent, y: res.yCurrent };
      setMode(mm); applyMap2DScrub(mm, world); return true;
    }
    if (r.kind === "plot") {
      const sweepPlot = state.cardPlots.get(r.cardId);
      const plot = sweepPlot ?? axisSeriesToPlotData(state.doc.cards[r.cardId], state.snap.cards[r.cardId], state.plotCursorX.get(r.cardId));
      if (!plot) return false;
      if (sweepPlot) { state.baselineSnap = state.snap; state.deltaFadeUntil = 0; }
      const pm: Extract<DragMode, { kind: "plotScrub" }> = {
        kind: "plotScrub", cardId: r.cardId, rect: r.rect, isSweep: Boolean(sweepPlot),
        currentX: plot.currentX, minX: plot.minX, maxX: plot.maxX, inputSymbol: plot.inputSymbol, inputUnit: plot.inputUnit,
        outputLabel: plot.outputLabel, outputUnit: plot.outputUnit ?? "", xs: plot.xs, ys: plot.ys,
      };
      setMode(pm); applyPlotScrub(pm, world.x); return true;
    }
    if (r.kind === "link" && r.linkId) {
      state.selectedLinkId = r.linkId; state.selectedCardIds.clear(); state.impact = null;
      state.selectionChangedAt = performance.now(); state.scheduleDraw(); return true;
    }
    return false;
  }
  canvas.addEventListener("contextmenu", (e) => {
    if (mode.kind === "grab") { e.preventDefault(); cancelActiveDrag(); return; }
    handleCanvasContextMenu(e, state, hud);
  });
  canvas.addEventListener("pointerdown", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    state.closeAllPopovers(); closeInspector(); document.getElementById("csv-editor-popover")?.remove();
    if (mode.kind === "grab") { if (e.button === 2) cancelActiveDrag(); else commitMoveDrag(); return; }
    if (e.button === 1 || (e.button === 0 && state.activeTool === "pan")) { state.cancelCameraAnim(); setMode({ kind: "pan", startScreen: { x: e.clientX, y: e.clientY } }); return; }
    if (e.button !== 0) return;
    if (state.activeBlueprint) { state.stampBlueprintAt(state.activeBlueprint, world.x, world.y); return; }
    if (state.cropCardId) {
      const ir = cropImgRect(state.cropCardId);
      if (ir) {
        const sx = clamp(world.x, ir.x, ir.x + ir.width), sy = clamp(world.y, ir.y, ir.y + ir.height);
        state.cropDragRect = { x: sx, y: sy, width: 0, height: 0 };
        setMode({ kind: "crop", cardId: state.cropCardId, startWorld: { x: sx, y: sy } }); state.scheduleDraw(); return;
      }
      state.cropCardId = null;
    }
    if (state.activeTool === "link") {
      let fromCardId: string | null = null, fromSymbol: string | null = null, startWorld = world;
      const r = topHit(world.x, world.y, (h) => {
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
    if (state.activeTool === "ink" || state.inkMode) {
      if (state.inkTool === "eraser") { setMode({ kind: "erase" }); eraseAtWorld(world.x, world.y); return; }
      if (state.inkTool === "text") {
        hud.openTransientInput({ x: world.x, y: world.y - 12, width: 220, height: 24 }, "", (val) => {
          const txt = val.trim(); if (!txt) return;
          state.commit([{ op: "addCard", card: makeCard("", "Callout", { x: world.x, y: world.y - 12, width: Math.max(120, txt.length * 8.5 + 20), height: 30 }, null, { tags: ["sketch"], visual: { type: "sketch", marks: [{ shape: "text", u: 0.04, v: 0.22, text: txt, color: state.inkColor }] } }) }], "Add whiteboard callout");
        }, { placeholder: "Annotate whiteboard…" });
        return;
      }
      const hitId = hitTestCardInMemory(world.x, world.y);
      const hitCard = hitId ? state.doc.cards[hitId] : undefined;
      if (hitCard && !(hitCard.visual?.type === "sketch" && !hitCard.model)) {
        const b = hitCard.bounds, h = Math.max(1, cardHeight(hitCard));
        setMode({ kind: "ink", cardId: hitCard.id, tool: state.inkTool, points: [{ u: (world.x - b.x) / b.width, v: (world.y - b.y) / h }] });
        return;
      }
      state.draftInk = { tool: state.inkTool, color: state.inkColor, width: state.inkWidth, points: [world] };
      setMode({ kind: "canvasInk", tool: state.inkTool, points: [world] });
      state.scheduleDraw();
      return;
    }
    if (topHit(world.x, world.y, (r) => handleHitRegionDown(r, world, e))) return;
    const hits = state.engine.hitTest(world.x, world.y);
    if (hits.length > 0) {
      const topId = hits[0];
      state.selectedLinkId = null;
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
    if (state.activeBlueprint) { state.blueprintCursor = world; canvas.style.cursor = "crosshair"; state.scheduleDraw(); return; }
    if (state.pieMenu) {
      let best: PieActionId | null = null, bestD = 56;
      for (const [id, , dx, dy] of PIE_WEDGES) {
        const d = Math.hypot(e.clientX - (state.pieMenu.screenX + dx), e.clientY - (state.pieMenu.screenY + dy));
        if (d < bestD) { bestD = d; best = id; }
      }
      if (best !== state.pieMenu.hovered) { state.pieMenu.hovered = best; if (best) playGameTone("tick"); state.scheduleDraw(); }
      return;
    }
    if (mode.kind === "none") {
      const nextHover = hitTestCardInMemory(world.x, world.y);
      if (nextHover !== state.hoveredCardId) { state.hoveredCardId = nextHover; state.scheduleDraw(); }
      let cursor = state.cropCardId || state.activeTool === "ink" || state.activeTool === "link"
        ? "crosshair" : state.activeTool === "pan" ? "grab" : "default";
      let nextSubHover: string | null = null, nextBundleHover: string | null = null;
      let nextErr: { text: string; screenX: number; screenY: number } | null = null;
      const r = topHit(world.x, world.y);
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
          if (le && ERR_LINK_STATUS.has(le.status)) nextErr = { text: le.message || `Link ${le.status}`, screenX: e.clientX, screenY: e.clientY };
        }
      }
      const errChanged = (nextErr?.text ?? null) !== (state.hoveredError?.text ?? null)
        || (nextErr !== null && (Math.abs(nextErr.screenX - (state.hoveredError?.screenX ?? 0)) > 2 || Math.abs(nextErr.screenY - (state.hoveredError?.screenY ?? 0)) > 2));
      if (nextSubHover !== state.hoveredSubsystemTag || nextBundleHover !== state.hoveredBundleKey || errChanged) {
        state.hoveredSubsystemTag = nextSubHover; state.hoveredBundleKey = nextBundleHover; state.hoveredError = nextErr; state.scheduleDraw();
      }
      canvas.style.cursor = cursor;
      const nextWall = r?.kind === "mapWall" ? { cardId: r.cardId, gateIndex: r.gateIndex ?? -1 } : null, nextRow = r?.kind === "gate" ? { cardId: r.cardId, lineIndex: r.lineIndex ?? -1 } : null;
      if (JSON.stringify([nextWall, nextRow]) !== JSON.stringify([state.hoveredMapWall ?? null, state.hoveredGateRow ?? null])) { state.hoveredMapWall = nextWall; state.hoveredGateRow = nextRow; state.scheduleDraw(); }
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
    } else if (mode.kind === "map3dOrbit") {
      state.map3dAngles.set(mode.cardId, { yaw: mode.startYaw + (e.clientX - mode.startScreen.x) * 0.012, pitch: clamp(mode.startPitch + (e.clientY - mode.startScreen.y) * 0.01, -1.2, 1.2) });
      state.scheduleDraw(); return;
    } else if (mode.kind === "map2dScrub") {
      applyMap2DScrub(mode, world);
      return;
    } else if (mode.kind === "plotScrub") {
      applyPlotScrub(mode, world.x);
      return;
    } else if (mode.kind === "scrub") {
      const { lit } = mode, scale = Math.abs(lit.num) > 1e-30 ? Math.abs(lit.num) : 1;
      const deltaPx = mode.vertical ? (mode.startScreenY ?? e.clientY) - e.clientY : e.clientX - mode.startScreenX;
      mode.currentNum = Number((lit.num + deltaPx * (e.shiftKey ? 0.002 : 0.01) * scale).toPrecision(4));
      state.scrubLabel = `${lit.sym} = ${mode.currentNum} ${lit.unit && lit.unit !== "1" ? lit.unit : ""}`.trim();
      const ov = [{ cardId: mode.cardId, symbol: lit.sym, value: mode.currentNum, unit: lit.unit || "1" }];
      state.snap = state.engine.previewEvaluate(ov);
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
      const pt = { u: (world.x - b.x) / b.width, v: (world.y - b.y) / h };
      if (mode.tool === "pen") mode.points.push(pt); else mode.points = [mode.points[0], pt];
      card.markup = [...card.markup.filter((s) => s.id !== "__draft__"), { id: "__draft__", color: state.inkColor, width: state.inkWidth, points: shapeToCardMarkup(mode.tool, mode.points) }];
    } else if (mode.kind === "canvasInk") {
      if (mode.tool === "pen") mode.points.push(world); else mode.points = [mode.points[0], world];
      if (state.draftInk) state.draftInk.points = mode.points;
    } else if (mode.kind === "erase") {
      eraseAtWorld(world.x, world.y); return;
    } else return;
    state.scheduleDraw();
  });
  canvas.addEventListener("pointerleave", () => { if (state.hoveredError || state.hoveredMapWall || state.hoveredGateRow) { state.hoveredError = null; state.hoveredMapWall = null; state.hoveredGateRow = null; state.scheduleDraw(); } });
  canvas.addEventListener("pointerup", (e) => {
    if (mode.kind === "grab") return;
    if (mode.kind === "map2dScrub") {
      const preBaseline = state.baselineSnap, { cardId, res, x, y } = mode;
      state.map2dCursors.delete(cardId);
      let committed = false;
      const axes = [[res.xCardId, res.xSymbol, x, res.xUnit], [res.yCardId, res.ySymbol, y, res.yUnit]] as const;
      const activeCase = state.getOverlayCase();
      if (activeCase) {
        const nextOv: Record<string, string> = {};
        for (const [cid, sym, val, srcU] of axes) {
          const tab = activeTabOf(state.doc.cards[cid], preBaseline?.cards[cid] ?? state.snap.cards[cid]);
          const p = tab?.lines.map(parseScrubLiteral).find((l) => l?.sym === sym);
          nextOv[`${cid}.${sym}`] = p
            ? formatLiteralRhs(convertValueToUnit(state, val, srcU, p.unit, cid, sym), p.tolOp, p.tolStr, p.unit, p.unitFirst)
            : formatLiteralRhs(val, "", "", srcU || "1");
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
          const lit = idx >= 0 ? parseScrubLiteral(entry.lines[idx]) : null;
          if (!lit) continue;
          const next = patchAssignmentLine(entry.lines[idx], convertValueToUnit(state, val, srcU, lit.unit, cid, sym));
          if (next) { entry.lines[idx] = next; patched.set(key, entry); }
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
        if (tab && idx >= 0) { commitLiteralLine(pm.cardId, tab.id, idx, pm.currentX, pm.inputUnit); committed = true; }
      } else if (mode.kind === "scrub" && mode.currentNum !== mode.lit.num) {
        commitLiteralLine(mode.cardId, mode.tabId, mode.lineIndex, mode.currentNum);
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
      } else if (Math.hypot(dl.cursorWorld.x - dl.startWorld.x, dl.cursorWorld.y - dl.startWorld.y) > 44) {
        const srcCard = state.doc.cards[dl.fromCardId];
        const newCard = makeCard("", "Downstream", { x: dl.cursorWorld.x, y: dl.cursorWorld.y - 44, width: 260 }, [`out = ${dl.fromSymbol}`], { tags: srcCard?.tags.length ? [...srcCard.tags] : ["scratch"] });
        const res = state.commit([
          { op: "addCard", alias: "wire_spawn", card: newCard },
          { op: "addLink", link: { id: "", kind: { type: "flow" }, muted: false, waypoints: [], from: { anchor: "symbol", cardId: dl.fromCardId, symbol: dl.fromSymbol }, to: { anchor: "symbol", cardId: "$wire_spawn", symbol: dl.fromSymbol } } },
        ], `Spawn wired card from ${dl.fromSymbol}`);
        const newId = res.aliases["wire_spawn"];
        if (newId) hud.startNewCardFlow(newId);
      } else state.scheduleDraw();
    } else if (mode.kind === "crop" && mode.cardId) {
      const c = state.doc.cards[mode.cardId], ir = cropImgRect(mode.cardId), r = state.cropDragRect;
      state.cropCardId = null; state.cropDragRect = null; setMode({ kind: "none" });
      if (c && ir && r && r.width >= 4 && r.height >= 4) {
        const u = clamp((r.x - ir.x) / ir.width, 0, 0.95), v = clamp((r.y - ir.y) / ir.height, 0, 0.95), w = clamp(r.width / ir.width, 0.05, 1 - u), h = clamp(r.height / ir.height, 0.05, 1 - v);
        state.commit([{ op: "addCard", alias: "crop_card", card: makeCard("", `${c.name} (crop)`, { x: c.bounds.x + c.bounds.width + 28, y: c.bounds.y, width: 220, height: 168 }, null, { tags: c.tags.length ? [...c.tags] : ["reference"], visual: { type: "crop", sourceCard: c.id, page: 0, rect: [u, v, w, h] } }) }, { op: "addLink", link: { id: "", muted: false, waypoints: [], from: { anchor: "card", cardId: c.id }, to: { anchor: "card", cardId: "$crop_card" }, kind: { type: "provenance", pinnedRevision: state.doc.revision, intent: "Cropped datasheet region" } } }], `Crop datasheet region from ${c.name}`);
        state.showToast(`Cropped region from ${c.name}`);
      } else state.scheduleDraw();
    } else if (mode.kind === "poke") { state.undo(); setMode({ kind: "none" }); state.refresh(); }
    else if (mode.kind === "lift") {
      if (state.liftedBaseSnap) state.snap = state.liftedBaseSnap;
      state.liftedGate = null; state.liftedBaseSnap = null; state.syncViewCards();
      setMode({ kind: "none" }); playGameTone("tick"); hud.renderHud(); state.scheduleDraw();
    }
    else if (mode.kind === "move" || mode.kind === "resize") commitMoveDrag();
    else if (mode.kind === "marquee" && state.marquee) { const { x, y, width, height } = state.marquee; state.selectedCardIds = new Set(state.engine.queryRect(x, y, width, height)); if (state.selectedCardIds.size > 0) state.selectionChangedAt = performance.now(); state.marquee = null; setMode({ kind: "none" }); state.scheduleDraw(); }
    else if (mode.kind === "ink" && mode.points.length >= 2) { const { cardId, tool, points } = mode; setMode({ kind: "none" }); state.commit([{ op: "attachMarkup", cardId, strokes: [{ id: `ink-${Date.now()}`, color: state.inkColor, width: state.inkWidth, points: shapeToCardMarkup(tool, points) }] }], "Attach ink markup"); }
    else if (mode.kind === "canvasInk") { const { tool, points } = mode; state.draftInk = null; setMode({ kind: "none" }); commitCanvasInk(tool, points); }
    else setMode({ kind: "none" });
  });
  canvas.addEventListener("dblclick", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    for (const r of state.hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;
      if (r.kind === "subsystemHeader" && r.subsystemTag) {
        const oldTag = r.subsystemTag;
        hud.openTransientInput(r.rect, oldTag, (val) => { const nextTag = val.trim().toLowerCase(); if (!nextTag || nextTag === oldTag) return; const cmds = cardsByTag(state.doc, oldTag).map((c) => ({ op: "setTags" as const, cardId: c.id, tags: [nextTag, ...c.tags.slice(1)] })); if (cmds.length) state.commit(cmds, `Rename subsystem ${oldTag} -> ${nextTag}`); });
        return;
      }
      if (r.kind === "subsystem" && r.subsystemTag) { const ids = cardsByTag(state.doc, r.subsystemTag).map((c) => c.id); if (ids.length) state.fitCameraToCards(ids); return; }
      if (r.kind === "title") {
        if (state.collapsedParents.has(r.cardId)) { state.toggleCollapseParent(r.cardId); return; }
        const card = state.doc.cards[r.cardId];
        if (card?.visual?.type === "sketch" && !card.model) { openSketchEditPopover(state, card.id); return; }
        if (card) hud.openTransientInput(r.rect, card.name, (val) => { if (val.trim()) state.commit([{ op: "updateCard", cardId: card.id, patch: { name: val.trim() } }], `Rename ${card.name} -> ${val.trim()}`); }); return;
      }
      if (r.kind === "line" && r.tabId && r.lineIndex !== undefined) { openLineEditor(r.cardId, r.tabId, r.lineIndex, r.rect); return; }
    }
    const hitCard = Object.values(state.doc.cards).find((c) => c.visual?.type === "sketch" && !c.model && pointInRect(world.x, world.y, c.bounds));
    if (hitCard) { openSketchEditPopover(state, hitCard.id); return; }
    const beforeIds = new Set(Object.keys(state.doc.cards));
    state.commit([{ op: "addCard", card: makeCard("", "Component", { x: world.x - 130, y: world.y - 40 }, ["x = 10"]) }], "Quick-create Card on canvas");
    const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id)); if (newId) hud.startNewCardFlow(newId);
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault(); state.cancelCameraAnim();
    if (e.ctrlKey || e.metaKey) {
      const before = state.screenToWorld(e.clientX, e.clientY);
      state.camera.zoom = clamp(state.camera.zoom * Math.exp(-e.deltaY * 0.002), 0.12, 3);
      state.camera.x = e.clientX - before.x * state.camera.zoom; state.camera.y = e.clientY - before.y * state.camera.zoom;
      state.btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;
    } else { state.camera.x -= e.deltaX; state.camera.y -= e.deltaY; }
    state.scheduleDraw();
  }, { passive: false });
  canvas.addEventListener("dragover", (e) => e.preventDefault());
  canvas.addEventListener("drop", async (e) => {
    e.preventDefault();
    const pos = state.screenToWorld(e.clientX, e.clientY);
    const blkData = e.dataTransfer?.getData("application/x-manifold-block");
    if (blkData) {
      if (blkData.startsWith("block:")) { const b = PHYSICS_BLOCKS.find((x) => x.id === blkData.slice(6)); if (b) spawnPhysicsBlock(state, hud, b, pos); }
      else if (blkData === "view:3d" || blkData === "view:2d") addFeasibleMapCard(state, hud, blkData.slice(5) as "2d" | "3d", pos);
      else if (blkData === "view:pareto" || blkData === "view:tornado") addOutputCard(state, hud, blkData.slice(5) as "pareto" | "tornado", pos);
      else if (blkData === "view:sankey") addSankeyCard(state, hud, pos);
      return;
    }
    const file = e.dataTransfer?.files?.[0]; if (!file) return;
    if (file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv" || file.type === "application/vnd.ms-excel") {
      const text = await file.text(), targets = parseBenchCsv(text, state.doc);
      if (targets?.length) { loadBenchTargets(targets, true); state.showToast(`Loaded ${targets.length} bench targets — fitted to model`); return; }
      const lines = text.trim().split(/\r?\n/), headers = (lines[0] ?? "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
      const hash = state.engine.putAsset(new TextEncoder().encode(text), "text/csv", file.name), cardName = file.name.replace(/\.csv$/i, "") || "CSV Table";
      state.commit([{ op: "addCard", alias: "csv_drop", card: makeCard("", cardName, pos, headers.length ? [`rows = ${Math.max(0, lines.length - 1)}`] : [], { tags: ["data"] }) }, { op: "setCardData", cardId: "$csv_drop", data: { asset: hash, columns: headers.map((name) => ({ name, unit: null })), inlineCsv: text.slice(0, 65000), keyColumn: headers[0] ?? null } }], `Import CSV ${file.name}`);
      state.showToast(`Imported CSV: ${cardName} (${headers.length} cols)`); return;
    }
    if (!file.type.startsWith("image/")) return;
    const hash = state.engine.putAsset(new Uint8Array(await file.arrayBuffer()), file.type, file.name);
    const newCardId = state.commit([{ op: "addCard", alias: "img_drop", card: makeCard("", file.name, { x: pos.x, y: pos.y, width: 280, height: 220 }, null, { tags: ["reference"], visual: { type: "media", asset: hash, mime: file.type, naturalW: 640, naturalH: 480 } }) }], `Drop image ${file.name}`).aliases["img_drop"];
    if (newCardId) { state.selectCard(newCardId); hud.renderHud(); }
    state.showToast("Dropped datasheet — click Crop to extract & cite a region");
  });
  const toggleMuteSelection = () => {
    if (state.selectedBundleLinkIds?.length) { const next = !state.selectedBundleLinkIds.every((id) => state.doc.links[id]?.muted); state.commit(state.selectedBundleLinkIds.map((linkId) => ({ op: "setLinkMuted" as const, linkId, muted: next })), `${next ? "Mute" : "Restore"} interface bundle`); }
    else if (state.selectedLinkId) state.commit([{ op: "setLinkMuted", linkId: state.selectedLinkId, muted: !state.doc.links[state.selectedLinkId]?.muted }]);
    else if (state.selectedCardIds.size > 0) muteCards(state, Array.from(state.selectedCardIds));
    else if (state.hoveredSubsystemTag) { const tag = state.hoveredSubsystemTag, ids = cardsByTag(state.doc, tag).map((c) => c.id); if (ids.length) state.showToast(`${muteCards(state, ids, `Toggle ${tag.toUpperCase()}`) ? "Shed" : "Restored"} ${tag.toUpperCase()} (${ids.length} modules)`); }
  };
  const setTool = (tool: AppState["activeTool"]) => { state.activeTool = tool; state.inkMode = tool === "ink"; hud.renderHud(); };
  const SIMPLE_KEYS: Record<string, (e: KeyboardEvent) => void> = {
    a: (e) => { e.preventDefault(); hud.openPalette(); }, v: () => setTool("select"), l: () => setTool("link"), h: () => setTool("pan"),
    i: () => setTool(state.inkMode ? "select" : "ink"), t: () => runAction("cycle-theme"), p: () => runAction("toggle-plot"), c: () => runAction("toggle-compare"), m: toggleMuteSelection,
    e: () => { state.visualMode = !state.visualMode; state.expandedMathCards.clear(); hud.renderHud(); state.scheduleDraw(); },
    f: (e) => { e.preventDefault(); const ids = state.selectedCardIds.size ? Array.from(state.selectedCardIds) : state.hoveredSubsystemTag ? cardsByTag(state.doc, state.hoveredSubsystemTag).map((c) => c.id) : []; state.fitCameraToCards(ids.length ? ids : undefined); },
    g: (e) => { if (!state.selectedCardIds.size) return; e.preventDefault(); const fb = state.doc.cards[Array.from(state.selectedCardIds)[0]]?.bounds, startWorld = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y); setMode({ kind: "grab", startWorld, origBounds: snapshotBounds(state.selectedCardIds) }); state.grabAxis = { axis: "none", originWorld: fb ? { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 } : startWorld }; state.scheduleDraw(); },
  };
  window.addEventListener("keydown", (e) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (/^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable)) return;
    const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (e.key === "Tab" && !mod && !e.altKey) {
      if (state.editingSketchCardId) { e.preventDefault(); closeInspector(); return; }
      const [cid] = state.selectedCardIds;
      if (cid && state.doc.cards[cid]?.visual?.type === "sketch") { e.preventDefault(); openSketchEditPopover(state, cid); return; }
    }
    if (e.key === "Escape") {
      const csvPop = document.getElementById("csv-editor-popover"), inspPop = document.getElementById("inspector-popover");
      const anyPopoverOpen = Boolean(document.querySelector(".popover:not(.hidden), #spawn-palette:not(.hidden)"));
      if (state.activeBlueprint || state.cropCardId) {
        e.preventDefault(); state.activeBlueprint = null; state.blueprintCursor = null; state.cropCardId = null; state.cropDragRect = null;
        if (mode.kind === "crop") setMode({ kind: "none" }); state.scheduleDraw();
      } else if (state.backSolvePreview) { e.preventDefault(); state.cancelBackSolvePreview(); }
      else if (mode.kind !== "none") { e.preventDefault(); cancelActiveDrag(); }
      else if (inspPop) { e.preventDefault(); closeInspector(); }
      else if (csvPop) { e.preventDefault(); csvPop.remove(); }
      else if (state.xrayTarget) { e.preventDefault(); state.xrayTarget = null; state.scheduleDraw(); }
      else if (anyPopoverOpen) state.closeAllPopovers();
      else if (state.activeTool !== "select") { e.preventDefault(); setTool("select"); }
      else if (document.body.classList.contains("presentation-mode")) { e.preventDefault(); document.body.classList.remove("presentation-mode"); state.showToast("Exited Review Mode", 1600); }
      else state.closeAllPopovers();
      return;
    }
    if (e.key === "Enter" && state.backSolvePreview && mode.kind === "none") { e.preventDefault(); state.applyBackSolvePreview(); return; }
    if (!mod && !e.altKey && (e.key === "1" || e.key === "2" || e.key === "3") && state.selectedCardIds.size === 1) {
      const [cardId] = state.selectedCardIds, card = state.doc.cards[cardId], tab = card?.model?.tabs[Number(e.key) - 1];
      if (card && tab && (state.snap.cards[cardId]?.activeTab ?? card.model?.activeTab) !== tab.id) {
        e.preventDefault();
        if (!upsertCaseDelta(state, { tabSelections: { [cardId]: tab.id } }, `Switch ${card.name} to ${tab.name}`)) state.commit([{ op: "setActiveTab", cardId, tabId: tab.id }], `Switch ${card.name} to ${tab.name}`);
        state.showToast(`${card.name} → ${tab.name}`); return;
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
    if (e.shiftKey && !mod && (k === "l" || (!e.altKey && (k === "b" || k === "f")))) { e.preventDefault(); runAction(k === "l" ? "auto-organize" : k === "b" ? "stamp-blueprint" : "toggle-presentation"); return; }
    if (e.key === "?") { state.togglePopover(helpPopover); return; }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (state.selectedLinkId) { const id = state.selectedLinkId; state.selectedLinkId = null; state.commit([{ op: "deleteLinks", linkIds: [id] }], "Delete link"); }
      else if (state.selectedCardIds.size) { const ids = Array.from(state.selectedCardIds); state.selectedCardIds.clear(); state.impact = null; state.commit([{ op: "deleteCards", cardIds: ids }], "Delete cards"); }
      return;
    }
    if (k === "z" && !mod && !e.repeat) { state.lensIdx = e.shiftKey ? (state.lensIdx === 2 ? 0 : 2) : (state.lensIdx === 1 ? 0 : 1); hud.renderHud(); state.scheduleDraw(); return; }
    if (k === "q" && !mod && !e.altKey && !e.repeat) { e.preventDefault(); state.pieMenu = { screenX: state.lastMouseScreen.x, screenY: state.lastMouseScreen.y, hovered: null }; playGameTone("tick"); state.scheduleDraw(); return; }
    if (e.code === "Space" && !state.blinkActive) {
      e.preventDefault();
      if (state.doc.cases.length < 2) { state.showToast("Add a second Case to use Space Blink Compare", 1800); return; }
      const curId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id, altCase = state.doc.cases.find((c) => c.id !== curId)?.id;
      if (altCase) { state.blinkActive = true; state.baselineSnap = state.snap; state.refresh([altCase]); }
      return;
    }
    if (k === "w" && !mod && !e.altKey) {
      const wpt = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
      const gh = topHit(wpt.x, wpt.y, (r) => r.kind === "gate" || r.kind === "mapWall"), hit = gh ? gateOfHit(gh) : null;
      if (gh && hit) {
        e.preventDefault();
        const { cardId, gate: g, gateKey } = hit, order = ["hypothesis", "target", "hard"] as const;
        const nextTier = order[(order.indexOf(g.tier ?? "hard") + (e.shiftKey ? 2 : 1)) % 3];
        const prevMeta = state.doc.cards[cardId]?.model?.gates?.[gateKey], prov0 = prevMeta?.provenance ?? null, box = { ...gh.rect, width: Math.max(gh.rect.width, 220), height: 24 };
        const save = (provenance: Provenance | null) => {
          state.commit([{ op: "setGateMeta", cardId, gateKey, meta: { tier: nextTier, muted: prevMeta?.muted ?? false, provenance, rationale: prevMeta?.rationale ?? null } }], `Set gate ${gateKey} -> ${nextTier}`);
          state.showToast(`Gate ${g.raw} → ${nextTier.toUpperCase()}`);
        };
        if (nextTier === "hypothesis") save(prov0);
        else if (nextTier === "target") {
          const owner0 = prov0?.kind === "target" ? prov0.owner : "";
          save({ kind: "target", owner: owner0 });
          hud.openTransientInput(box, owner0, (val) => { if (val.trim() !== owner0) save({ kind: "target", owner: val.trim() }); }, { placeholder: "Target owner (optional) · Enter/Esc accepts" });
        } else {
          const ref0 = prov0?.kind === "cited" ? prov0.reference : "";
          hud.openTransientInput(box, ref0, (val) => { if (val.trim()) save({ kind: "cited", reference: val.trim() }); else state.showToast("Walls require evidence: cite a datasheet or card"); }, { placeholder: "Wall evidence: datasheet / card (Esc aborts)" });
        }
        return;
      }
    }
    if (!mod && !e.altKey && (!e.shiftKey || !["v", "l", "h"].includes(k))) SIMPLE_KEYS[k]?.(e);
  });
  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "q" && state.pieMenu) {
      const act = state.pieMenu.hovered; state.pieMenu = null; state.scheduleDraw();
      if (act === "visual") { state.visualMode = !state.visualMode; state.expandedMathCards.clear(); hud.renderHud(); state.scheduleDraw(); }
      else if (act === "explore") document.getElementById("btn-explore")?.click();
      else if (act === "draw") setTool(state.inkMode ? "select" : "ink");
      else if (act === "compare" || act === "organize" || act === "margins") runAction(act === "compare" ? "toggle-compare" : act === "organize" ? "auto-organize" : "cycle-lens");
    }
    if (e.code === "Space" && state.blinkActive) { state.blinkActive = false; state.baselineSnap = null; state.refresh(); }
  });
  window.addEventListener("blur", () => { if (state.blinkActive) { state.blinkActive = false; state.baselineSnap = null; state.deltaFadeUntil = 0; state.refresh(); } else state.scheduleDraw(); });
}
