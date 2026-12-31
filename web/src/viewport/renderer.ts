import type { Card, CardEval, Document, EvaluatedSnapshot, ImpactGraph, LinkEval, Point2D, Rect, SymbolEval, Tab } from "../engine/generated/index.ts";
import { activeTabOf, hiddenByCollapsedParent, parseAssignSym, type BlueprintTemplate, type CachedViewMap } from "../state.ts";
import { LITERAL_SCRUB_RE, compactValueText, drawEquationText, drawFormattedMath, drawTelemetryValue, extractFreeRhsVars, fmtNum, formatScaledUnit, measureTelemetryValue, parseAnyQuantity, parseScrubLiteral } from "./mathFormat.ts";
import { drawCardSweepPlot, drawDraftingGrid, drawErrorTooltip, drawMinimap, drawProbeHud, drawRadialPieMenu, drawXrayPopover, type Camera, type CardPlotData, type HoveredErrorState, type PieMenuState, type ProbeHudState, type XrayTargetState } from "./overlays.ts";
import { computeSubsystemHulls, drawArrowhead, drawCardSemanticPlate, drawRoundedPolyline, drawSubsystemFlowBundles, drawSubsystemHull, segmentIntersectsRect } from "./semanticZoom.ts";
import { FONT_KEYCAP, FONT_LINK_PILL, FONT_MONO_BOLD, FONT_MONO_SEMIBOLD, FONT_SANS, FONT_SMALL, FONT_SMALL_BOLD, drawPill, drawRightBadge, drawTextPill, getTheme, roundRect, subsystemCode, truncateToWidth, type ShadingLens, type ThemeId, type ThemeMode, type ThemePalette } from "./theme.ts";
import { drawMap2DCrosshair, drawSankeyViewCard } from "./viewCards.ts";

export { LITERAL_SCRUB_RE, parseScrubLiteral };
export type { Camera, CardPlotData, HoveredErrorState, PieMenuState, ProbeHudState, ShadingLens, ThemeId, ThemeMode, XrayTargetState };

export interface HitRegion {
  kind:
    | "title" | "count" | "tab" | "addTab" | "line" | "addLine" | "scrub" | "gate"
    | "outHandle" | "inHandle" | "resize" | "link" | "plot" | "map2d" | "subsystem" | "subsystemHeader" | "bundle" | "csvBadge"
    | "errorRow" | "valueXray" | "runPlugin" | "sankeyUnit";
  cardId: string; subsystemTag?: string; bundleKey?: string; linkIds?: string[];
  tabId?: string; linkId?: string; lineIndex?: number; symbol?: string; text?: string; rect: Rect;
}

export interface DraftLinkState {
  fromCardId: string; fromSymbol: string; startWorld: Point2D; cursorWorld: Point2D;
  snappedTarget?: { cardId: string; symbol: string; point: Point2D } | null; sourceUnit?: string;
  compatibleKeys?: Set<string>; incompatibleMap?: Map<string, string>;
  mismatchTarget?: { cardId: string; symbol: string; unit: string; point: Point2D } | null;
}

export interface GrabAxisState { axis: "none" | "x" | "y"; originWorld: Point2D }
export interface AlignGuides { x?: number; y?: number }

export interface RenderState {
  doc: Document; snap: EvaluatedSnapshot; baselineSnap: EvaluatedSnapshot | null;
  deltaAlpha?: number; nowMs?: number; isDragging?: boolean; dragGhosts?: Rect[] | null;
  proposalPreviewActive?: boolean; proposalGhostRects?: Rect[]; proposalGhostLinks?: Array<{ from: Point2D; to: Point2D }>;
  camera: Camera; theme: ThemeMode; selectedCardIds: Set<string>; selectedLinkId: string | null;
  hoveredCardId: string | null; hoveredSubsystemTag?: string | null; hoveredBundleKey?: string | null;
  selectedBundleLinkIds?: string[] | null; gateFlipRipples?: Map<string, { startMs: number; pass: boolean }>;
  shadowPrices?: Map<string, number> | null; previewMutedCards?: Set<string> | null;
  impact: ImpactGraph | null; activeTag: string | null; globalPlanes: [boolean, boolean, boolean];
  lens: ShadingLens; blinkActive: boolean; marquee: Rect | null; draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null; alignGuides: AlignGuides | null; proposalCardIds: Set<string>;
  cardPlots: Map<string, CardPlotData>; plotCursorX?: Map<string, number>; pieMenu: PieMenuState | null;
  probe: ProbeHudState | null; scrubLabel: string | null; imageCache: Map<string, HTMLImageElement>;
  viewMapCache?: Map<string, CachedViewMap>; map2dCursors?: Map<string, { x: number; y: number }>;
  benchResiduals?: Map<string, Array<{ symbol: string; errorPct: number }>>; showMinimap?: boolean;
  collapsedParents?: Set<string>; activeBlueprint?: BlueprintTemplate | null; blueprintCursor?: Point2D | null;
  cropCardId?: string | null; cropDragRect?: Rect | null; activeSeqStepIndex?: number | null; activeSeqStepCaseId?: string | null;
  hoveredError?: HoveredErrorState | null; xrayTarget?: XrayTargetState | null;
}

interface PortAnchors { out: Map<string, Point2D>; in: Map<string, Point2D> }

const lineErrorOf = (ce: CardEval | undefined, line: string, i: number): string => {
  const sym = parseAssignSym(line);
  return ce?.errors[i] || (sym ? ce?.symbols[sym]?.error : "") || "";
};

function extraCardSymbolRows(tab: Tab, ce: CardEval | undefined, definedSyms: Set<string>): Array<[string, SymbolEval]> {
  if (!ce) return [];
  if (tab.fidelity.kind === "linked" && tab.lines.length === 0) return Object.entries(ce.symbols);
  if (tab.fidelity.kind === "plugin") return Object.entries(ce.symbols).filter(([k, v]) => !definedSyms.has(k) && (v.value.kind === "scalar" || v.value.kind === "ensemble"));
  return [];
}

function drawTinyLock(ctx: CanvasRenderingContext2D, lx: number, midY: number, color: string): void {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.15;
  ctx.beginPath(); ctx.arc(lx + 4, midY - 2, 2.2, Math.PI, 0); ctx.stroke();
  roundRect(ctx, lx + 1.2, midY - 1.5, 5.6, 5, 1.1); ctx.stroke(); ctx.restore();
}

function drawRowSocket(ctx: CanvasRenderingContext2D, x: number, y: number, cardId: string, sym: string, dl: DraftLinkState | null, t: ThemePalette, hollowAmber: boolean): void {
  const key = `${cardId}:${sym}`;
  if (dl && cardId !== dl.fromCardId && dl.compatibleKeys?.has(key)) {
    ctx.save(); ctx.globalAlpha *= 0.45; drawPortSocket(ctx, x, y, 7, "transparent", t.passFg, 1.4); ctx.restore();
    drawPortSocket(ctx, x, y, 4, t.cardBg, t.passFg, 1.6);
  } else if (dl && cardId !== dl.fromCardId && dl.incompatibleMap?.has(key)) {
    ctx.save(); ctx.globalAlpha *= 0.22; drawPortSocket(ctx, x, y, 4, t.cardBg, t.inkMuted, 1.2); ctx.restore();
  } else if (hollowAmber) drawPortSocket(ctx, x, y, 4.1, t.cardBg, t.amberFg, 1.7);
  else drawPortSocket(ctx, x, y, 4, t.cardBg, t.inkMuted, 1.2);
}

const drawDivider = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color: string) => {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
};

const drawCardShell = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, sel: boolean, t: ThemePalette) => {
  ctx.save(); ctx.shadowColor = t.cardShadow; ctx.shadowBlur = sel ? 10 : 6; ctx.shadowOffsetY = sel ? 3 : 2;
  drawPill(ctx, x, y, w, h, r, fill); ctx.restore();
};

const drawPortSocket = (ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string, stroke: string, lw: number) => {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke();
};

function drawCornerReticle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  const pad = 4, arm = 7, cr = r + pad, lx = x - pad, rx = x + w + pad, ty = y - pad, by = y + h + pad;
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[lx, ty, 1, 1], [rx, ty, -1, 1], [lx, by, 1, -1], [rx, by, -1, -1]]) {
    ctx.moveTo(cx, cy + dy * (cr + arm)); ctx.lineTo(cx, cy + dy * cr); ctx.quadraticCurveTo(cx, cy, cx + dx * cr, cy); ctx.lineTo(cx + dx * (cr + arm), cy);
  }
  ctx.stroke(); ctx.restore();
}

const drawDashedGuide = (ctx: CanvasRenderingContext2D, color: string, width: number, dash: [number, number], lines: Array<[number, number, number, number]>) => {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
  for (const [x1, y1, x2, y2] of lines) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.stroke(); ctx.restore();
};

const drawBoxOverlay = (ctx: CanvasRenderingContext2D, r: Rect, fill: string, stroke: string, lw: number, dash?: [number, number]) => {
  ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = lw; if (dash) ctx.setLineDash(dash);
  ctx.fillRect(r.x, r.y, r.width, r.height); ctx.strokeRect(r.x, r.y, r.width, r.height); if (dash) ctx.setLineDash([]);
};

const drawDeltaBadge = (ctx: CanvasRenderingContext2D, rightX: number, midY: number, text: string, bg: string, fg: string, alpha: number, border?: string): number => {
  ctx.save(); ctx.globalAlpha *= alpha; const left = drawRightBadge(ctx, rightX, midY, text, bg, fg, border) - 3; ctx.restore(); return left;
};

function cardFrameStyle(
  t: ThemePalette, opts: { isSelected: boolean; lens: ShadingLens; blinkChanged: boolean; isUpstream: boolean; isDownstream: boolean },
  hasFail: boolean, worstMargin: number | null,
): { border: string; lineWidth: number; alpha: number } {
  if (opts.isSelected) return { border: t.cardSelectedBorder, lineWidth: 1.5, alpha: 1 };
  if (opts.lens === "margin" && worstMargin !== null) {
    return hasFail || worstMargin < 0 ? { border: t.failFg, lineWidth: 2.0, alpha: 1 }
      : worstMargin < 15 ? { border: t.amberFg, lineWidth: 1.8, alpha: 1 } : { border: t.passFg, lineWidth: 1.6, alpha: 1 };
  }
  if (opts.blinkChanged) return { border: t.amberFg, lineWidth: 1.4, alpha: 0.72 };
  if (hasFail) return { border: t.failFg, lineWidth: 1.15, alpha: 0.45 };
  if (opts.isUpstream) return { border: t.amberFg, lineWidth: 1.25, alpha: 0.6 };
  if (opts.isDownstream) return { border: t.accent, lineWidth: 1.25, alpha: 0.6 };
  return { border: t.cardBorder, lineWidth: 1, alpha: 1 };
}

export function axisSeriesToPlotData(card: Card | undefined, ce: CardEval | undefined, cursorX?: number): CardPlotData | undefined {
  if (!ce) return undefined;
  for (const [sym, se] of Object.entries(ce.symbols)) {
    if (se.value.kind !== "axisSeries" || se.value.xValues.length < 2 || se.value.values.length < 2) continue;
    const { xValues: xs, values: ys } = se.value;
    let limitY: number | undefined, limitOp: "<=" | ">=" | undefined;
    const tab = activeTabOf(card, ce), symStem = sym.toLowerCase();
    for (const g of ce.gates) {
      const raw = tab?.lines[g.lineIndex] ?? g.raw, gm = raw.match(/(<=|>=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)/);
      if (gm && (raw.slice(0, raw.indexOf(gm[1])).toLowerCase().includes(symStem) || ce.gates.length === 1)) { limitOp = gm[1] as "<=" | ">="; limitY = Number(gm[2]); break; }
    }
    return {
      inputCardId: ce.cardId, inputSymbol: se.value.axis || "x", inputUnit: se.value.xUnit ?? "",
      outputLabel: se.value.label || sym, outputUnit: se.value.unit ?? "", isSeries: true,
      xs, ys, currentX: cursorX !== undefined ? cursorX : xs[xs.length - 1], minX: xs[0], maxX: xs[xs.length - 1], limitY, limitOp,
    };
  }
  return undefined;
}

export function computeCardHeight(card: Card, ce: CardEval | undefined, hasPlot = false): number {
  let h = 42;
  const hasAxis = Boolean(axisSeriesToPlotData(card, ce));
  if (card.model && card.visual?.type !== "view") {
    const tab = activeTabOf(card, ce);
    if (card.model.tabs.length > 1) h += 24;
    if (ce?.status.state === "error") h += 22;
    if (tab) {
      if (tab.fidelity.kind === "linked" && tab.lines.length === 0) h += 18;
      let errRows = 0;
      const definedSyms = new Set<string>();
      for (let i = 0; i < tab.lines.length; i++) {
        const s = parseAssignSym(tab.lines[i]); if (s) definedSyms.add(s);
        if (lineErrorOf(ce, tab.lines[i], i)) errRows++;
      }
      h += (tab.lines.length + extraCardSymbolRows(tab, ce, definedSyms).length) * 25 + errRows * 18 + 16;
    }
    if (!hasPlot && !hasAxis && ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot || hasAxis) h += 96;
  return Math.max(card.bounds.height, h);
}

function drawSignalPulse(ctx: CanvasRenderingContext2D, pipeColor: string, ink: string, lod: 0 | 1 | 2, zoom: number, nowMs: number): void {
  const s = lod === 0 ? 1 : 1 / zoom;
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.globalAlpha = 0.14; ctx.strokeStyle = pipeColor; ctx.lineWidth = 5.05 * s; ctx.stroke();
  ctx.globalAlpha = 0.9; ctx.lineWidth = 1.85 * s; ctx.stroke();
  ctx.globalAlpha = 0.85; ctx.strokeStyle = ink; ctx.lineWidth = 1.45 * s;
  ctx.setLineDash([2.5, 18]); ctx.lineDashOffset = -(nowMs * 0.026); ctx.stroke(); ctx.restore();
}

/** Immediate-mode Canvas2D scene graph renderer. */
export function renderCanvas(ctx: CanvasRenderingContext2D, width: number, height: number, state: RenderState): HitRegion[] {
  const { doc, snap, camera } = state, theme = getTheme(state.theme).palette, hitRegions: HitRegion[] = [];
  ctx.save(); ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, width, height);
  drawDraftingGrid(ctx, width, height, camera, theme);
  ctx.translate(camera.x, camera.y); ctx.scale(camera.zoom, camera.zoom);

  if (state.alignGuides) {
    const lines: Array<[number, number, number, number]> = [];
    if (state.alignGuides.x !== undefined) lines.push([state.alignGuides.x, -5000, state.alignGuides.x, 5000]);
    if (state.alignGuides.y !== undefined) lines.push([-5000, state.alignGuides.y, 5000, state.alignGuides.y]);
    drawDashedGuide(ctx, "#ec4899", 1 / camera.zoom, [4 / camera.zoom, 3 / camera.zoom], lines);
  }
  if (state.grabAxis && state.grabAxis.axis !== "none") {
    const { x: ox, y: oy } = state.grabAxis.originWorld, isX = state.grabAxis.axis === "x";
    drawDashedGuide(ctx, isX ? "#ef4444" : "#22c55e", 1.2 / camera.zoom, [6 / camera.zoom, 4 / camera.zoom], [isX ? [ox - 5000, oy, ox + 5000, oy] : [ox, oy - 5000, ox, oy + 5000]]);
  }

  const collapsedParents = state.collapsedParents ?? new Set<string>(), hiddenCards = hiddenByCollapsedParent(doc, collapsedParents);
  const collapsedAncestorOf = new Map<string, string>(), collapsedDescendants = new Map<string, Card[]>();
  if (collapsedParents.size > 0) {
    for (const card of Object.values(doc.cards)) {
      let pid = card.parentId, outermost: string | null = null;
      const seen = new Set<string>([card.id]);
      while (pid && !seen.has(pid)) { if (collapsedParents.has(pid)) outermost = pid; seen.add(pid); pid = doc.cards[pid]?.parentId; }
      if (outermost) { collapsedAncestorOf.set(card.id, outermost); (collapsedDescendants.get(outermost) ?? collapsedDescendants.set(outermost, []).get(outermost)!).push(card); }
    }
  }
  const staleLinkIds = new Set(snap.staleLinks.map((s) => s.linkId));

  const cardHeights = new Map<string, number>(), portAnchors = new Map<string, PortAnchors>();
  const cardAabbs: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id], chipKids = collapsedParents.has(card.id) ? collapsedDescendants.get(card.id) : undefined;
    const rollupCount = Object.keys(ce?.subtreeRollups ?? {}).length;
    const ch = chipKids?.length ? Math.max(82, 44 + Math.min(Math.max(1, rollupCount), 5) * 19 + (rollupCount > 5 ? 16 : 8)) : computeCardHeight(card, ce, state.cardPlots.has(card.id));
    cardHeights.set(card.id, ch); portAnchors.set(card.id, computeCardPortAnchors(card, ce));
    if (!hiddenCards.has(card.id)) cardAabbs.push({ id: card.id, x: card.bounds.x, y: card.bounds.y, w: card.bounds.width, h: ch });
  }
  const getCardHeight = (c: Card): number => cardHeights.get(c.id) ?? c.bounds.height;
  const linkEvalMap = new Map<string, LinkEval>(snap.links.map((le) => [le.linkId, le]));
  const upstreamSet = new Set(state.impact?.upstream ?? []), downstreamSet = new Set(state.impact?.downstream ?? []), focusId = state.impact?.focusCardId ?? null;

  const lod: 0 | 1 | 2 = camera.zoom < 0.32 ? 2 : camera.zoom < 0.56 ? 1 : 0;
  const hulls = computeSubsystemHulls(doc, snap, state.cardPlots, getCardHeight), hullByTag = new Map(hulls.map((h) => [h.tag, h]));
  const lod2Bundled = lod === 2 && hulls.length >= 2, hulledIds = new Set(lod2Bundled ? hulls.flatMap((h) => h.cardIds) : []);

  if (hulls.length >= 2) {
    const focusSub = state.hoveredSubsystemTag ?? null, connectedSubs = new Set<string>();
    if (focusSub) {
      connectedSubs.add(focusSub);
      for (const link of Object.values(doc.links)) {
        const ft = doc.cards[link.from.cardId]?.tags[0], tt = doc.cards[link.to.cardId]?.tags[0];
        if (ft === focusSub && tt) connectedSubs.add(tt); if (tt === focusSub && ft) connectedSubs.add(ft);
      }
    }
    for (const hull of hulls) {
      drawSubsystemHull(ctx, hull, doc, snap, state.cardPlots, getCardHeight, {
        theme, zoom: camera.zoom, lod, dimmed: (state.activeTag !== null && state.activeTag !== hull.tag) || (lod === 2 && focusSub !== null && !connectedSubs.has(hull.tag)),
        isSelected: hull.cardIds.length > 0 && hull.cardIds.every((id) => state.selectedCardIds.has(id)),
        isHovered: state.hoveredSubsystemTag === hull.tag, selectedCardIds: state.selectedCardIds, upstreamSet, downstreamSet,
        gateFlipRipples: state.gateFlipRipples, shadowPrices: state.shadowPrices, previewMutedCards: state.previewMutedCards, hitRegions,
      });
    }
  }

  // 1. Links
  const hoverId = !state.isDragging ? state.hoveredCardId : null, placedPills: Rect[] = [];
  const deferredPills: Array<{ px: number; py: number; pw: number; ph: number; label: string; bg: string; border: string; fg: string; alpha: number }> = [];
  const portOrEdge = (card: Card, effId: string, ep: { cardId: string; anchor: string; symbol?: string }, side: "out" | "in"): Point2D =>
    (effId === ep.cardId && ep.anchor === "symbol" && ep.symbol && portAnchors.get(card.id)?.[side].get(ep.symbol))
    || { x: card.bounds.x + (side === "out" ? card.bounds.width : 0), y: card.bounds.y + getCardHeight(card) * 0.5 };

  let laneCounter = 0;
  for (const link of Object.values(doc.links)) {
    const effFromId = collapsedAncestorOf.get(link.from.cardId) ?? link.from.cardId, effToId = collapsedAncestorOf.get(link.to.cardId) ?? link.to.cardId;
    if (lod2Bundled && hulledIds.has(effFromId) && hulledIds.has(effToId)) continue;
    if (effFromId === effToId && (hiddenCards.has(link.from.cardId) || hiddenCards.has(link.to.cardId))) continue;
    const fromCard = doc.cards[effFromId], toCard = doc.cards[effToId];
    if (!fromCard || !toCard) continue;

    const fromTag = fromCard.tags[0] ?? null, toTag = toCard.tags[0] ?? null;
    const isCrossSubsystem = Boolean(hulls.length >= 2 && fromTag && toTag && fromTag !== toTag);
    const start = portOrEdge(fromCard, effFromId, link.from, "out"), end = portOrEdge(toCard, effToId, link.to, "in");
    const le = linkEvalMap.get(link.id), isLinkSelected = state.selectedLinkId === link.id;
    const inFocus = (id: string) => id === focusId || upstreamSet.has(id) || downstreamSet.has(id);
    const isUpLink = focusId !== null && (toCard.id === focusId || upstreamSet.has(toCard.id)) && upstreamSet.has(fromCard.id);
    const isDownLink = focusId !== null && (fromCard.id === focusId || downstreamSet.has(fromCard.id)) && downstreamSet.has(toCard.id);
    const isHighlighted = isLinkSelected || (focusId !== null && inFocus(fromCard.id) && inFocus(toCard.id));
    const isHover1Hop = hoverId !== null && (fromCard.id === hoverId || toCard.id === hoverId);
    const dimByFocus = focusId !== null && !isHighlighted;
    const dimByTag = state.activeTag !== null && !fromCard.tags.includes(state.activeTag) && !toCard.tags.includes(state.activeTag);
    const blockers = cardAabbs.filter((b) => b.id !== fromCard.id && b.id !== toCard.id && segmentIntersectsRect(start.x, start.y, end.x, end.y, b.x - 10, b.y - 10, b.w + 20, b.h + 20));

    ctx.save();
    const isProvenance = link.kind.type === "provenance", isStale = isProvenance && staleLinkIds.has(link.id);
    const baseAlpha = lod === 1 && !isHighlighted ? (isCrossSubsystem ? 0.34 : 0.2) : isStale ? 0.92 : isProvenance ? 0.6 : 0.92;
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.1 : link.muted ? 0.25 : isHover1Hop ? 0.98 : (hoverId !== null && !isHighlighted) ? 0.28 : baseAlpha;
    const isErr = le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle" || le?.status === "missing-source";
    const stroke = isLinkSelected ? theme.ink : isErr ? theme.failFg : isStale ? theme.amberFg : isUpLink ? theme.amberFg
      : isDownLink ? theme.accent : isHover1Hop ? (toCard.id === hoverId ? theme.amberFg : theme.accent) : isProvenance ? theme.inkSubtle : theme.linkDefault;

    ctx.strokeStyle = stroke;
    const screenW = isLinkSelected ? 2.4 : isHover1Hop ? (isHighlighted ? 2.6 : 2.0) : isHighlighted ? 1.9 : isProvenance ? 1.15 : 1.3;
    ctx.lineWidth = lod === 0 ? screenW : screenW / camera.zoom;
    if (link.muted) ctx.setLineDash([5, 4]); else if (isProvenance) ctx.setLineDash([4, 4]);

    let midpoint: Point2D;
    if (isProvenance) {
      const h = Math.max(48, Math.min(200, Math.abs(end.x - start.x) * 0.44));
      ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.bezierCurveTo(start.x + h, start.y, end.x - h, end.y, end.x, end.y); ctx.stroke();
      midpoint = { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 };
    } else if (blockers.length > 0 || end.x - start.x < 44) {
      const topY = (blockers.length ? Math.min(...blockers.map((b) => b.y)) : Math.min(fromCard.bounds.y, toCard.bounds.y)) - 22;
      const botY = (blockers.length ? Math.max(...blockers.map((b) => b.y + b.h)) : Math.max(fromCard.bounds.y + getCardHeight(fromCard), toCard.bounds.y + getCardHeight(toCard))) + 22;
      const avgY = (start.y + end.y) * 0.5, channelY = (Math.abs(avgY - topY) <= Math.abs(botY - avgY) ? topY : botY) + ((laneCounter++ % 5) - 2) * 8;
      const stubOut = start.x + 22, stubIn = end.x - 22;
      drawRoundedPolyline(ctx, [start, { x: stubOut, y: start.y }, { x: stubOut, y: channelY }, { x: stubIn, y: channelY }, { x: stubIn, y: end.y }, end], 8);
      ctx.stroke(); midpoint = { x: (stubOut + stubIn) * 0.5, y: channelY };
    } else if (Math.abs(end.y - start.y) < 3) {
      ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      midpoint = { x: (start.x + end.x) * 0.5, y: start.y };
    } else {
      const gap = end.x - start.x, laneShift = ((laneCounter++ % 5) - 2) * 7;
      const busX = Math.max(start.x + 16, Math.min(end.x - 18, (gap >= 100 ? start.x + Math.min(gap * 0.36, 46) : (start.x + end.x) * 0.5) + laneShift));
      drawRoundedPolyline(ctx, [start, { x: busX, y: start.y }, { x: busX, y: end.y }, end], 7);
      ctx.stroke(); midpoint = { x: busX, y: (start.y + end.y) * 0.5 };
    }

    const shouldPulse = !isProvenance && !link.muted && !dimByFocus && !dimByTag && (isHover1Hop || isHighlighted || state.selectedCardIds.has(fromCard.id) || state.selectedCardIds.has(toCard.id) || Boolean(state.scrubLabel) || state.baselineSnap !== null);
    if (shouldPulse) drawSignalPulse(ctx, isErr ? theme.failFg : isUpLink || (hoverId && toCard.id === hoverId) ? theme.amberFg : theme.accent, theme.ink, lod, camera.zoom, state.nowMs ?? 0);
    ctx.setLineDash([]);

    if (lod === 0 || isHighlighted || (lod === 1 && isCrossSubsystem)) {
      const s = lod === 0 ? 1 : 1 / camera.zoom;
      if (shouldPulse) { ctx.save(); ctx.globalAlpha = 0.45; ctx.strokeStyle = stroke; ctx.lineWidth = s; ctx.beginPath(); ctx.arc(start.x, start.y, 4.4 * s, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
      ctx.fillStyle = stroke; ctx.beginPath(); ctx.arc(start.x, start.y, 2.6 * s, 0, Math.PI * 2); ctx.fill();
      drawArrowhead(ctx, end.x, end.y, 0, 6.8 * s, 0.45);
    }

    if (isLinkSelected || isHighlighted || isHover1Hop || isErr || isStale) {
      const errLbl = le?.status === "cycle" ? "! CYCLE" : le?.status === "unit-mismatch" ? "! UNIT" : le?.status === "missing-source" ? "! MISSING"
        : le?.message ? `! ${le.message.slice(0, 18)}${le.message.length > 18 ? "…" : ""}` : "! ERR";
      const label = isStale ? "! STALE" : isErr ? errLbl : le?.formatted && le.formatted !== "—" ? compactValueText(le.formatted) : "·";
      ctx.font = FONT_LINK_PILL;
      const pw = Math.max(22, ctx.measureText(label).width + 10), ph = 15;
      const anchorNearInput = !isProvenance && !isStale && end.x - start.x >= pw + 28;
      const px = anchorNearInput ? end.x - pw - 13 : midpoint.x - pw / 2;
      let py = anchorNearInput ? end.y - ph / 2 : midpoint.y - ph / 2;
      const overlaps = (rx: number, ry: number) => placedPills.some((p) => rx < p.x + p.width + 2 && rx + pw + 2 > p.x && ry < p.y + p.height + 2 && ry + ph + 2 > p.y);
      for (let step = 1; step <= 4 && overlaps(px, py); step++) {
        const up = py - step * (ph + 3), dn = py + step * (ph + 3);
        if (!overlaps(px, up)) { py = up; break; } if (!overlaps(px, dn)) { py = dn; break; }
      }
      placedPills.push({ x: px, y: py, width: pw, height: ph });
      deferredPills.push({
        px, py, pw, ph, label, alpha: ctx.globalAlpha,
        bg: isLinkSelected ? theme.ink : isErr ? theme.failBg : isStale ? theme.amberBg : theme.linkPillBg,
        border: isLinkSelected ? theme.ink : isStale ? theme.amberFg : stroke,
        fg: isLinkSelected ? theme.cardBg : isErr ? theme.failFg : isStale ? theme.amberFg : theme.ink,
      });
      hitRegions.push({ kind: "link", cardId: fromCard.id, linkId: link.id, rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 } });
    } else if (lod === 0) hitRegions.push({ kind: "link", cardId: fromCard.id, linkId: link.id, rect: { x: midpoint.x - 16, y: midpoint.y - 10, width: 32, height: 20 } });
    ctx.restore();
  }
  for (const p of deferredPills) {
    ctx.save(); ctx.globalAlpha = p.alpha; ctx.font = FONT_LINK_PILL;
    drawTextPill(ctx, p.px, p.py, p.pw, p.ph, 4, p.bg, p.fg, p.label, p.px + 5, p.py + p.ph / 2, p.border); ctx.restore();
  }

  for (const g of state.dragGhosts ?? []) drawConstructionGhost(ctx, g);
  for (const g of state.proposalGhostRects ?? []) drawConstructionGhost(ctx, g, "+ NEW");
  if (state.proposalGhostLinks?.length) {
    ctx.save(); ctx.globalAlpha = 0.55; ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    for (const l of state.proposalGhostLinks) {
      const h = Math.max(40, Math.abs(l.to.x - l.from.x) * 0.42);
      ctx.beginPath(); ctx.moveTo(l.from.x, l.from.y); ctx.bezierCurveTo(l.from.x + h, l.from.y, l.to.x - h, l.to.y, l.to.x, l.to.y); ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Unified 3-Plane Cards (at LOD 2, still render un-hulled cards: singletons, untagged, views, media)
  const activeIds = state.activeSeqStepCaseId ? [...snap.activeCases, state.activeSeqStepCaseId] : snap.activeCases;
  for (const card of Object.values(doc.cards)) {
    if (hiddenCards.has(card.id) || (lod2Bundled && hulledIds.has(card.id))) continue;
    const ce = snap.cards[card.id], baseCe = state.baselineSnap?.cards[card.id];
    const isSelected = state.selectedCardIds.has(card.id), isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
    const isUpstream = upstreamSet.has(card.id), isDownstream = downstreamSet.has(card.id);
    const dimByFocus = focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
    const dimByTag = state.activeTag !== null && !card.tags.includes(state.activeTag);
    const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);
    const chipKids = collapsedParents.has(card.id) ? collapsedDescendants.get(card.id) : undefined;

    ctx.save();
    ctx.globalAlpha = dimByTag ? 0.14 : dimByFocus ? 0.24 : state.blinkActive && !blinkChanged ? 0.5
      : card.muted || ce?.status.state === "muted" ? 0.42
      : state.lens === "margin" && (!ce || ce.gates.length === 0) && !isSelected && !isHovered ? 0.46 : 1.0;

    let effectiveActiveCount = card.activeCount ?? card.count;
    for (const cid of activeIds) {
      const cObj = doc.cases.find((k) => k.id === cid);
      if (cObj?.activeCounts[card.id] !== undefined) effectiveActiveCount = cObj.activeCounts[card.id];
      if (cObj?.kind.kind === "sequence" && cObj.kind.steps.length > 0) {
        const stepIdx = state.activeSeqStepIndex != null
          ? Math.max(0, Math.min(cObj.kind.steps.length - 1, state.activeSeqStepIndex))
          : cObj.kind.steps.length - 1;
        const stepCaseId = cObj.kind.steps[stepIdx].caseId;
        const stepOv = doc.cases.find((k) => k.id === stepCaseId)?.activeCounts[card.id];
        if (stepOv !== undefined) effectiveActiveCount = stepOv;
      }
    }

    const ch = getCardHeight(card), isRichVisual = card.visual?.type === "view" || card.visual?.type === "media" || card.visual?.type === "crop";
    if (chipKids?.length && lod === 0) drawSubsystemChip(ctx, card, ce, chipKids, snap, ch, theme, isSelected, isUpstream, isDownstream, hitRegions);
    else if (lod === 0 || isRichVisual) drawCard(ctx, state, theme, card, ce, baseCe, { height: ch, isSelected, isHovered, isUpstream, isDownstream, effectiveActiveCount, blinkChanged, hitRegions });
    else drawCardSemanticPlate(ctx, card, ce, ch, { theme, zoom: camera.zoom, isSelected, isUpstream, isDownstream, hitRegions });
    ctx.restore();
  }

  if (lod2Bundled) {
    drawSubsystemFlowBundles(ctx, doc, hulls, hullByTag, linkEvalMap, theme, camera.zoom, {
      hoveredSubsystemTag: state.hoveredSubsystemTag ?? null, hoveredBundleKey: state.hoveredBundleKey ?? null,
      selectedBundleLinkIds: state.selectedBundleLinkIds ?? null, previewMutedCards: state.previewMutedCards ?? null, hitRegions,
    });
  }

  if (state.draftLink) {
    const dl = state.draftLink, targetPt = dl.snappedTarget?.point ?? dl.mismatchTarget?.point ?? dl.cursorWorld;
    const handle = Math.max(48, Math.abs(targetPt.x - dl.startWorld.x) * 0.45);
    ctx.save(); ctx.beginPath(); ctx.moveTo(dl.startWorld.x, dl.startWorld.y);
    ctx.bezierCurveTo(dl.startWorld.x + handle, dl.startWorld.y, targetPt.x - handle, targetPt.y, targetPt.x, targetPt.y);
    ctx.strokeStyle = dl.snappedTarget ? theme.passFg : dl.mismatchTarget ? theme.failFg : theme.accent;
    ctx.lineWidth = 2.2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    if (dl.snappedTarget) {
      drawPortSocket(ctx, targetPt.x, targetPt.y, 7, "transparent", theme.passFg, 2);
      drawPortSocket(ctx, targetPt.x, targetPt.y, 3.2, theme.passFg, theme.passFg, 1);
      const pill = `${dl.fromSymbol} → ${dl.snappedTarget.symbol}`; ctx.font = FONT_MONO_BOLD;
      drawTextPill(ctx, targetPt.x + 12, targetPt.y - 20, ctx.measureText(pill).width + 12, 18, 5, theme.passBg, theme.passFg, pill, targetPt.x + 18, targetPt.y - 11, theme.passFg, 1.2);
    } else if (dl.mismatchTarget) {
      drawPortSocket(ctx, targetPt.x, targetPt.y, 7, "transparent", theme.failFg, 2);
      const pill = `${dl.sourceUnit || "?"} ✕ ${dl.mismatchTarget.unit}`; ctx.font = FONT_MONO_BOLD;
      drawTextPill(ctx, targetPt.x + 12, targetPt.y - 20, ctx.measureText(pill).width + 12, 18, 5, theme.failBg, theme.failFg, pill, targetPt.x + 18, targetPt.y - 11, theme.failFg, 1.2);
    }
    ctx.restore();
  }

  if (state.cropCardId && state.cropDragRect) {
    const r = state.cropDragRect; ctx.save();
    drawBoxOverlay(ctx, r, "rgba(245, 158, 11, 0.14)", "#f59e0b", 1.8 / camera.zoom, [5 / camera.zoom, 4 / camera.zoom]);
    ctx.font = FONT_MONO_BOLD; drawTextPill(ctx, r.x, r.y - 18, 42, 16, 4, "#f59e0b", "#111214", "CROP", r.x + 6, r.y - 10); ctx.restore();
  }

  if (state.activeBlueprint && state.blueprintCursor) {
    const gx = Math.round(state.blueprintCursor.x / 20) * 20, gy = Math.round(state.blueprintCursor.y / 20) * 20, byAlias = new Map<string, Rect>();
    for (const c of state.activeBlueprint.cards) { const r: Rect = { x: gx + c.dx, y: gy + c.dy, width: c.width, height: c.height }; byAlias.set(c.alias, r); drawConstructionGhost(ctx, r, c.name); }
    ctx.save(); ctx.globalAlpha = 0.42; ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    for (const l of state.activeBlueprint.links) { const f = byAlias.get(l.fromAlias), to = byAlias.get(l.toAlias); if (f && to) { ctx.beginPath(); ctx.moveTo(f.x + f.width, f.y + f.height * 0.5); ctx.lineTo(to.x, to.y + to.height * 0.5); ctx.stroke(); } }
    ctx.restore();
  }

  if (state.marquee) { ctx.save(); drawBoxOverlay(ctx, state.marquee, "rgba(56, 189, 248, 0.1)", theme.accent, 1 / camera.zoom); ctx.restore(); }
  ctx.restore();

  // Screen-space overlays
  if (state.probe) drawProbeHud(ctx, state.probe, state.probe.worldX * camera.zoom + camera.x, state.probe.worldY * camera.zoom + camera.y, width, height, theme);
  if (state.xrayTarget) drawXrayPopover(ctx, state.xrayTarget, doc, snap, width, height, theme, camera);
  if (state.hoveredError) drawErrorTooltip(ctx, state.hoveredError, width, height, theme);
  if (state.showMinimap && Object.keys(doc.cards).length >= 2) drawMinimap(ctx, doc, snap, state.selectedCardIds, camera, width, height, theme);
  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu, theme);
  if (state.scrubLabel) {
    ctx.save(); ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 22;
    ctx.shadowColor = theme.cardShadow; ctx.shadowBlur = 12;
    drawTextPill(ctx, width / 2 - tw / 2, 54, tw, 24, 12, theme.cardBg, theme.ink, state.scrubLabel, width / 2 - tw / 2 + 11, 66, theme.accent, 1.2);
    ctx.restore();
  }
  return hitRegions;
}

function computeCardPortAnchors(card: Card, ce: CardEval | undefined): PortAnchors {
  const out = new Map<string, Point2D>(), inn = new Map<string, Point2D>(), tab = activeTabOf(card, ce);
  if (!card.model || !tab || card.visual?.type === "view") return { out, in: inn };
  let curY = card.bounds.y + 40 + (card.model.tabs.length > 1 ? 24 : 0) + (ce?.status.state === "error" ? 22 : 0) + (tab.fidelity.kind === "linked" && tab.lines.length === 0 ? 18 : 0);
  const definedSyms = new Set(tab.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)));
  const freeRhs = extractFreeRhsVars(tab.lines, definedSyms);
  for (let i = 0; i < tab.lines.length; i++) {
    const line = tab.lines[i], sym = parseAssignSym(line), frees = freeRhs.get(i) ?? [];
    if (sym) out.set(sym, { x: card.bounds.x + card.bounds.width, y: curY + 9 });
    frees.forEach((fs, k) => { if (!inn.has(fs)) inn.set(fs, { x: card.bounds.x, y: frees.length === 1 ? curY + 9 : curY + 4 + (k / (frees.length - 1)) * 12 }); });
    if (sym && !inn.has(sym)) inn.set(sym, { x: card.bounds.x, y: curY + 9 });
    curY += 25 + (lineErrorOf(ce, line, i) ? 18 : 0);
  }
  for (const [sym] of extraCardSymbolRows(tab, ce, definedSyms)) { if (!out.has(sym)) out.set(sym, { x: card.bounds.x + card.bounds.width, y: curY + 9 }); curY += 25; }
  return { out, in: inn };
}

function drawConstructionGhost(ctx: CanvasRenderingContext2D, r: Rect, label?: string): void {
  ctx.save(); ctx.globalAlpha = 0.42; ctx.setLineDash([6, 4]);
  drawPill(ctx, r.x, r.y, r.width, r.height, 9, "rgba(56, 189, 248, 0.14)", "#38bdf8", 1.6);
  if (label) { ctx.setLineDash([]); ctx.font = FONT_MONO_BOLD; ctx.fillStyle = "#38bdf8"; ctx.textBaseline = "top"; ctx.fillText(label, r.x + 10, r.y + 8); }
  ctx.restore();
}

function formatNumericDelta(cur: SymbolEval, base: SymbolEval): string | null {
  const cv = cur.value.kind === "scalar" ? cur.value.value : cur.value.kind === "ensemble" ? cur.value.nominal : NaN;
  const bv = base.value.kind === "scalar" ? base.value.value : base.value.kind === "ensemble" ? base.value.nominal : NaN;
  const cu = "unit" in cur.value ? cur.value.unit : "", bu = "unit" in base.value ? base.value.unit : "";
  if (!Number.isFinite(cv) || !Number.isFinite(bv) || cu !== bu) return null;
  const d = cv - bv;
  if (Math.abs(d) <= (Math.abs(bv) > 1e-30 ? Math.abs(bv) * 0.002 : 1e-15)) return null;
  const abs = Math.abs(d), p = cu && cu !== "1" ? parseAnyQuantity(`${abs} ${cu}`) : null;
  return `${d > 0 ? "+" : "−"}${p ? formatScaledUnit(p.value, p.baseUnit) : cu && cu !== "1" ? `${fmtNum(abs, 2)} ${cu}` : fmtNum(abs, 2)}`;
}

function cardChangedFromBaseline(ce: CardEval | undefined, baseCe: CardEval | undefined): boolean {
  if (!ce || !baseCe) return ce !== baseCe;
  if (ce.gates.length !== baseCe.gates.length) return true;
  for (let i = 0; i < ce.gates.length; i++) if (ce.gates[i].pass !== baseCe.gates[i].pass) return true;
  for (const [k, v] of Object.entries(ce.symbols)) if (baseCe.symbols[k]?.formatted !== v.formatted) return true;
  return false;
}

function drawSubsystemChip(
  ctx: CanvasRenderingContext2D, card: Card, ce: CardEval | undefined, children: Card[], snap: EvaluatedSnapshot,
  h: number, t: ThemePalette, isSelected: boolean, isUpstream: boolean, isDownstream: boolean, hitRegions: HitRegion[],
): void {
  const { x, y, width: w } = card.bounds, R = 9;
  let totalGates = 0, failGates = 0;
  for (const child of children) { const cce = snap.cards[child.id]; if (cce) { totalGates += cce.gates.length; failGates += cce.gates.filter((g) => !g.pass).length; } }
  const hasFail = failGates > 0, hasPass = totalGates > 0 && !hasFail;

  ctx.save(); ctx.strokeStyle = isSelected ? t.cardSelectedBorder : t.cardBorder; ctx.lineWidth = 2;
  for (const frac of [0.3, 0.5, 0.7]) { const py = y + h * frac; ctx.beginPath(); ctx.moveTo(x - 5, py); ctx.lineTo(x, py); ctx.moveTo(x + w, py); ctx.lineTo(x + w + 5, py); ctx.stroke(); }
  ctx.restore();
  drawCardShell(ctx, x, y, w, h, R, t.cardHeaderBg, isSelected, t);
  roundRect(ctx, x, y, w, h, R);
  ctx.strokeStyle = isSelected ? t.cardSelectedBorder : hasFail ? t.failFg : isUpstream ? t.amberFg : isDownstream ? t.accent : t.cardBorder;
  ctx.lineWidth = isSelected ? 1.6 : 1.25; ctx.stroke();
  if (isSelected) drawCornerReticle(ctx, x, y, w, h, R, t.cardSelectedBorder);

  let rightCursor = x + w - 10;
  if (hasFail) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg) - 5;
  else if (hasPass) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg) - 5;
  rightCursor = drawRightBadge(ctx, rightCursor, y + 17, `${children.length} cards`, t.pillBg, t.inkMuted, t.divider);

  ctx.font = FONT_SANS; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText("▸", x + 10, y + 17);
  ctx.fillStyle = t.ink; ctx.fillText(truncateToWidth(ctx, card.name, Math.max(40, rightCursor - x - 30)), x + 23, y + 17);
  hitRegions.push({ kind: "title", cardId: card.id, rect: { x, y, width: w, height: h } });
  drawDivider(ctx, x, y + 34, w, t.divider);

  const rollups = Object.entries(ce?.subtreeRollups ?? {});
  let curY = y + 46;
  if (!rollups.length) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("Double-click or Tab to expand", x + 12, curY + 4); return; }
  for (const [sym, se] of rollups.slice(0, 5)) {
    const valLeft = drawTelemetryValue(ctx, compactValueText(se.formatted), x + w - 12, curY, t);
    ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted; ctx.fillText(truncateToWidth(ctx, sym, Math.max(40, valLeft - x - 18)), x + 12, curY); curY += 19;
  }
  if (rollups.length > 5) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText(`+${rollups.length - 5} more`, x + 12, curY); }
}

function drawCard(
  ctx: CanvasRenderingContext2D, state: RenderState, t: ThemePalette,
  card: Card, ce: CardEval | undefined, baseCe: CardEval | undefined,
  c: { height: number; isSelected: boolean; isHovered: boolean; isUpstream: boolean; isDownstream: boolean; effectiveActiveCount: number; blinkChanged: boolean; hitRegions: HitRegion[] },
): void {
  const { x, y, width: w } = card.bounds, h = c.height, R = 9;
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false, hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const hasErr = Boolean(ce?.status.state === "error" || (ce && (Object.keys(ce.errors).length > 0 || Object.values(ce.symbols).some((s) => Boolean(s.error)))));
  const domainCode = subsystemCode(card.tags), deltaAlpha = state.deltaAlpha ?? 0, dark = getTheme(state.theme).polarity === "dark";
  const amberChipBg = dark ? t.amberBg : "rgba(217, 119, 6, 0.14)", amberChipFg = dark ? t.amberFg : "#92400e", amberChipBorder = dark ? "rgba(252, 211, 77, 0.28)" : "rgba(180, 83, 9, 0.35)";

  drawCardShell(ctx, x, y, w, h, R, c.blinkChanged ? t.cardBgBlink : t.cardBg, c.isSelected, t);
  const worstMargin = ce && ce.gates.length > 0 ? Math.min(...ce.gates.map((g) => g.marginPct ?? (g.pass ? 25 : -25))) : null;
  ctx.save(); roundRect(ctx, x, y, w, h, R); ctx.clip();
  if (state.lens === "margin" && worstMargin !== null) {
    ctx.fillStyle = hasFail || worstMargin < 0 ? t.failRowWash : worstMargin < 15 ? t.amberBg : t.passRowWash;
    ctx.globalAlpha *= worstMargin >= 0 && worstMargin < 15 ? 0.22 : 0.85; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.055)"; ctx.fillRect(x, y, w, 1); ctx.restore();

  if (state.proposalCardIds.has(card.id)) {
    const prev = Boolean(state.proposalPreviewActive);
    ctx.save(); ctx.globalAlpha *= prev ? 0.42 : 0.85; ctx.setLineDash([6, 4]);
    drawPill(ctx, x - 4, y - 4, w + 8, h + 8, R + 3, prev ? "rgba(56, 189, 248, 0.14)" : "transparent", prev ? "#38bdf8" : t.accent, prev ? 1.8 : 1.6); ctx.restore();
  }

  const frame = cardFrameStyle(t, { isSelected: c.isSelected, lens: state.lens, blinkChanged: c.blinkChanged, isUpstream: c.isUpstream, isDownstream: c.isDownstream }, hasFail || hasErr, worstMargin);
  ctx.save(); ctx.globalAlpha *= frame.alpha; roundRect(ctx, x, y, w, h, R); ctx.strokeStyle = frame.border; ctx.lineWidth = frame.lineWidth; ctx.stroke(); ctx.restore();
  if (c.isSelected) drawCornerReticle(ctx, x, y, w, h, R, t.cardSelectedBorder);

  if (state.globalPlanes[0] && card.planes[0]?.visible) {
    const art = ce?.artifacts?.[0];
    let img: HTMLImageElement | undefined, cropRect: [number, number, number, number] | null = null;
    if (card.visual?.type === "media") img = state.imageCache.get(card.visual.asset);
    else if (card.visual?.type === "crop") { const src = state.doc.cards[card.visual.sourceCard]; if (src?.visual?.type === "media") img = state.imageCache.get(src.visual.asset); cropRect = card.visual.rect; }
    else if (art) img = state.imageCache.get(`art:${art.inputHash}:${art.index}`);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save(); ctx.globalAlpha *= card.planes[0].opacity; roundRect(ctx, x + 2, y + 34, w - 4, h - 36, R - 1); ctx.clip();
      if (cropRect) { const [u, v, cw, ch] = cropRect; ctx.drawImage(img, u * img.naturalWidth, v * img.naturalHeight, Math.max(1, cw * img.naturalWidth), Math.max(1, ch * img.naturalHeight), x + 2, y + 34, w - 4, h - 36); }
      else ctx.drawImage(img, x + 2, y + 34, w - 4, h - 36);
      ctx.restore();
    }
  }

  let rightCursor = x + w - 10;
  const activeTabObj = activeTabOf(card, ce);
  const pushHeaderBadge = (kind: HitRegion["kind"], right: number, text: string, bg: string, fg: string, border?: string) => {
    const left = drawRightBadge(ctx, right, y + 17, text, bg, fg, border);
    c.hitRegions.push({ kind, cardId: card.id, rect: { x: left - 2, y: y + 8, width: right - left + 4, height: 18 } });
    return left;
  };
  if (card.muted || ce?.status.state === "muted") rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg, t.divider);
  else if (ce?.status.state === "pendingPlugin") rightCursor = pushHeaderBadge("runPlugin", rightCursor, "PLUG…", t.amberBg, t.amberFg, t.amberFg);
  else if (hasFail) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg);
  else if (hasErr) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "ERR", t.failBg, t.failFg, t.failFg);
  else if (hasPass) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg);
  if (activeTabObj?.fidelity.kind === "plugin" && ce?.status.state !== "pendingPlugin") rightCursor = pushHeaderBadge("runPlugin", rightCursor - 5, "PLUG", t.pillBg, t.accent, t.divider);
  if (card.data?.inlineCsv) rightCursor = pushHeaderBadge("csvBadge", rightCursor - 5, `CSV ${Math.max(0, card.data.inlineCsv.trim().split(/\r?\n/).length - 1)}r`, t.pillBg, t.inkSecondary, t.divider);

  const isDegradedCount = c.effectiveActiveCount < card.count, countLabel = isDegradedCount ? `${c.effectiveActiveCount}/${card.count}×` : `${card.count}×`;
  let countX: number;
  if (isDegradedCount) countX = drawRightBadge(ctx, rightCursor - 5, y + 17, countLabel, amberChipBg, amberChipFg, amberChipBorder);
  else { ctx.font = FONT_MONO_BOLD; countX = rightCursor - 7 - ctx.measureText(countLabel).width; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText(countLabel, countX, y + 17); }
  c.hitRegions.push({ kind: "count", cardId: card.id, rect: { x: countX - 4, y: y + 8, width: rightCursor - countX + 2, height: 18 } });

  let titleLeftX = x + 11;
  const pipColor = hasFail || hasErr ? t.failFg : hasPass ? t.passFg : t.inkSubtle;
  if (domainCode) {
    ctx.font = FONT_KEYCAP; ctx.letterSpacing = "0.6px";
    const keyW = ctx.measureText(domainCode).width + 17;
    drawPill(ctx, titleLeftX, y + 9, keyW, 16, 4, t.pillBg, t.divider);
    ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX + 5, y + 15, 4, 4);
    ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText(domainCode, titleLeftX + 12, y + 17);
    ctx.letterSpacing = "0px"; titleLeftX += keyW + 8;
  } else { ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX, y + 15, 4, 4); titleLeftX += 10; }

  ctx.font = FONT_SANS; ctx.fillStyle = t.ink; ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, card.name, Math.max(40, countX - titleLeftX - 8)), titleLeftX, y + 17);
  c.hitRegions.push({ kind: "title", cardId: card.id, rect: { x: x + 8, y: y + 4, width: countX - x - 12, height: 26 } });
  drawDivider(ctx, x, y + 34, w, t.divider);

  if (state.globalPlanes[2] && card.planes[2]?.visible && card.model && card.visual?.type !== "view") {
    ctx.save(); ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    let curY = y + 34;
    if (card.model.tabs.length > 1) {
      const railH = 24, maxTabX = x + w - 6;
      ctx.save(); ctx.beginPath(); ctx.rect(x + 2, curY, w - 4, railH); ctx.clip();
      let tx = x + 12;
      for (const tabItem of card.model.tabs) {
        const active = tabItem.id === activeTabId;
        ctx.font = active ? FONT_SMALL_BOLD : FONT_SMALL;
        const tw = ctx.measureText(tabItem.name).width;
        ctx.fillStyle = active ? t.ink : t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText(tabItem.name, tx, curY + railH / 2);
        if (active) { ctx.fillStyle = t.ink; ctx.fillRect(tx, curY + railH - 1.5, tw, 1.5); }
        const hitW = Math.min(tw + 8, maxTabX - (tx - 4));
        if (hitW > 4) c.hitRegions.push({ kind: "tab", cardId: card.id, tabId: tabItem.id, rect: { x: tx - 4, y: curY + 2, width: hitW, height: railH - 2 } });
        tx += tw + 14;
      }
      if ((c.isHovered || c.isSelected) && tx < maxTabX - 4) { ctx.font = FONT_SMALL_BOLD; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("+", tx, curY + railH / 2); }
      if (tx < maxTabX) c.hitRegions.push({ kind: "addTab", cardId: card.id, rect: { x: tx - 4, y: curY + 2, width: Math.min(18, maxTabX - tx + 4), height: railH - 2 } });
      ctx.restore(); drawDivider(ctx, x, curY + railH, w, t.divider); curY += railH + 6;
    } else curY += 6;

    if (ce?.status.state === "error") {
      const msg = ce.status.message || "Evaluation error";
      drawPill(ctx, x + 10, curY - 1, w - 20, 17, 4, t.failBg, t.failFg, 0.7);
      ctx.font = FONT_LINK_PILL; ctx.fillStyle = t.failFg; ctx.textBaseline = "middle";
      ctx.fillText(truncateToWidth(ctx, `! ${msg}`, w - 30), x + 15, curY + 7.5);
      c.hitRegions.push({ kind: "errorRow", cardId: card.id, text: msg, rect: { x: x + 10, y: curY - 1, width: w - 20, height: 17 } });
      curY += 22;
    }

    if (activeTabObj) {
      if (activeTabObj.fidelity.kind === "linked" && activeTabObj.lines.length === 0) {
        const srcName = state.doc.cards[activeTabObj.fidelity.cardId]?.name ?? activeTabObj.fidelity.cardId;
        ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle";
        ctx.fillText(truncateToWidth(ctx, `Linked ← ${srcName}`, w - 24), x + 12, curY + 7); curY += 18;
      }

      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []), baseGateByLine = new Map(baseCe?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const definedSyms = new Set(activeTabObj.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)));
      const freeRhs = extractFreeRhsVars(activeTabObj.lines, definedSyms), boundSet = new Set(ce?.boundSymbols ?? []), incomingSyms = new Set<string>();
      for (const l of Object.values(state.doc.links)) {
        if (!l.muted && l.kind.type === "flow" && l.to.cardId === card.id) {
          const s = l.to.anchor === "symbol" ? l.to.symbol : l.from.anchor === "symbol" ? l.from.symbol : ""; if (s) incomingSyms.add(s);
        }
      }

      let deltaChipsDrawn = 0;
      const rowH = 25;
      for (let i = 0; i < activeTabObj.lines.length; i++) {
        const line = activeTabObj.lines[i], gate = gateByLine.get(i), errMsg = lineErrorOf(ce, line, i);
        const symName = parseAssignSym(line), symEval = symName ? ce?.symbols[symName] : undefined, baseSymEval = symName ? baseCe?.symbols[symName] : undefined;
        const meta = symName ? card.model.symbols[symName] : undefined, isSacred = meta?.lock === "sacred";
        const isLiteral = Boolean(parseScrubLiteral(line)), isBoundOverride = symName ? boundSet.has(symName) : false;

        if (gate) {
          ctx.save(); roundRect(ctx, x + 1, y + 1, w - 2, h - 2, R - 1); ctx.clip();
          ctx.fillStyle = gate.pass ? t.passRowWash : t.failRowWash; ctx.fillRect(x + 1, curY - 2, w - 2, rowH - 1);
          ctx.fillStyle = t.divider; ctx.fillRect(x + 1, curY - 2, w - 2, 1); ctx.restore();
        }

        let badgeLeftX = x + w - 12;
        if (gate) {
          const margin = gate.marginPct != null ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%` : "";
          badgeLeftX = drawRightBadge(ctx, x + w - 10, curY + 9, `${gate.pass ? "✓" : "✕"}${margin}`, gate.pass ? t.passBg : t.failBg, gate.pass ? t.passFg : t.failFg);
          const gaugeW = 30, gx = badgeLeftX - gaugeW - 6, gy = curY + 7, mp = gate.marginPct ?? (gate.pass ? 25 : -25);
          drawPill(ctx, gx, gy, gaugeW, 4, 2, t.gaugeTrack);
          drawPill(ctx, gx, gy, gaugeW * Math.min(1, Math.max(0.16, Math.abs(mp) / 60)), 4, 1.5, !gate.pass ? t.failFg : mp < 15 ? t.amberFg : t.passFg);
          badgeLeftX = gx - 4;
          if (deltaAlpha > 0 && deltaChipsDrawn < 2) {
            const bg = baseGateByLine.get(i), dm = gate.marginPct != null && bg?.marginPct != null ? gate.marginPct - bg.marginPct : 0;
            if (Math.abs(dm) >= 0.5) { badgeLeftX = drawDeltaBadge(ctx, badgeLeftX - 2, curY + 9, `${dm > 0 ? "+" : "−"}${Math.abs(dm).toFixed(0)}%`, dm > 0 ? t.passBg : t.failBg, dm > 0 ? t.passFg : t.failFg, deltaAlpha, dark ? undefined : dm > 0 ? "rgba(17, 99, 56, 0.32)" : "rgba(180, 35, 24, 0.32)"); deltaChipsDrawn++; }
          }
          c.hitRegions.push({ kind: "gate", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, rect: { x: gx, y: curY, width: x + w - 10 - gx, height: 19 } });
        } else if (symEval && symName) {
          const valChanged = state.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted), badgeLabel = isBoundOverride ? `● ${compact}` : compact;
          if (valChanged || isBoundOverride || (state.lens === "provenance" && isSacred)) {
            const useOverride = !valChanged && isBoundOverride;
            badgeLeftX = drawRightBadge(ctx, x + w - 11, curY + 9, badgeLabel, useOverride ? t.overrideBg : amberChipBg, useOverride ? t.overrideFg : amberChipFg, useOverride ? undefined : amberChipBorder);
          } else if (isLiteral && !isSacred) {
            const pw = measureTelemetryValue(ctx, badgeLabel, true) + 12, px = x + w - 11 - pw;
            drawPill(ctx, px, curY + 1, pw, 16, 4.5, t.pillBg, c.isHovered ? t.pillHoverBorder : t.pillBorder);
            drawTelemetryValue(ctx, badgeLabel, x + w - 17, curY + 9, t, true); badgeLeftX = px - 2;
          } else badgeLeftX = drawTelemetryValue(ctx, badgeLabel, x + w - 12, curY + 9, t) - 4;
          const valueLeftX = badgeLeftX;

          if (deltaAlpha > 0 && deltaChipsDrawn < 2 && !isLiteral && baseSymEval) {
            const deltaText = formatNumericDelta(symEval, baseSymEval);
            if (deltaText) { badgeLeftX = drawDeltaBadge(ctx, badgeLeftX - 3, curY + 9, deltaText, amberChipBg, amberChipFg, deltaAlpha, amberChipBorder); deltaChipsDrawn++; }
          }
          const residual = state.benchResiduals?.get(card.id)?.find((r) => r.symbol === symName);
          if (residual && Number.isFinite(residual.errorPct)) {
            const absErr = Math.abs(residual.errorPct);
            badgeLeftX = drawRightBadge(ctx, badgeLeftX - 3, curY + 9, `Δ ${residual.errorPct >= 0 ? "+" : ""}${residual.errorPct.toFixed(1)}%`, absErr <= 2 ? t.passBg : absErr <= 8 ? amberChipBg : t.failBg, absErr <= 2 ? t.passFg : absErr <= 8 ? amberChipFg : t.failFg, absErr > 2 && absErr <= 8 ? amberChipBorder : undefined) - 3;
          }
          if (isSacred) { drawTinyLock(ctx, badgeLeftX - 10, curY + 9, state.lens === "provenance" ? t.amberFg : t.inkMuted); badgeLeftX -= 13; }
          if (meta?.rollup) badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, meta.rollup === "sum" ? "Σ" : meta.rollup, t.pillBg, t.inkMuted, t.divider) - 2;
          if (meta?.scaleBy === "installedCount" && card.count > 1) badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, `×${card.count}`, t.pillBg, t.inkMuted, t.divider) - 2;
          else if (meta?.scaleBy === "activeCount" && (card.count > 1 || c.effectiveActiveCount !== card.count)) {
            const deg = c.effectiveActiveCount < card.count;
            badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, `×${c.effectiveActiveCount}`, deg ? amberChipBg : t.pillBg, deg ? amberChipFg : t.inkMuted, deg ? amberChipBorder : t.divider) - 2;
          }

          const valRect = { x: valueLeftX, y: curY, width: x + w - 11 - valueLeftX, height: 19 };
          if (!isSacred && isLiteral) c.hitRegions.push({ kind: "scrub", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: valRect });
          else if (!isLiteral) c.hitRegions.push({ kind: "valueXray", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: valRect });
          if (c.isHovered || c.isSelected) drawPortSocket(ctx, x + w, curY + 9, 3.5, c.isSelected ? t.accent : t.cardBg, t.accent, 1.4);
          c.hitRegions.push({ kind: "outHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: { x: x + w - 10, y: curY, width: 20, height: 19 } });
        }

        // Left-edge sockets: unbound RHS free variables (hollow amber) emitted BEFORE LHS sockets
        const frees = freeRhs.get(i) ?? [];
        frees.forEach((fs, k) => {
          const isUnbound = !incomingSyms.has(fs) && !boundSet.has(fs);
          if (!isUnbound && !c.isHovered) return;
          const sy = frees.length === 1 ? curY + 9 : curY + 4 + (k / (frees.length - 1)) * 12;
          drawRowSocket(ctx, x, sy, card.id, fs, state.draftLink, t, isUnbound);
          c.hitRegions.push({ kind: "inHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: fs, rect: { x: x - 10, y: sy - 9, width: 20, height: 18 } });
        });
        if (c.isHovered && symName) {
          if (!frees.length) drawRowSocket(ctx, x, curY + 9, card.id, symName, state.draftLink, t, false);
          c.hitRegions.push({ kind: "inHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: { x: x - 10, y: curY, width: 20, height: 19 } });
        }

        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        drawEquationText(ctx, line, x + 12, curY + 9, maxTextW, { theme: t, isError: Boolean(errMsg), isDerived: !isLiteral && !gate, isLiteral, isProvenance: state.lens === "provenance" });
        c.hitRegions.push({ kind: "line", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH } });
        curY += rowH;

        if (errMsg) {
          const ey = curY - 3;
          drawPill(ctx, x + 10, ey, w - 20, 15, 3.5, t.failBg, t.failFg, 0.65);
          ctx.font = FONT_LINK_PILL; ctx.fillStyle = t.failFg; ctx.textBaseline = "middle";
          ctx.fillText(truncateToWidth(ctx, `! ${errMsg}`, w - 30), x + 15, ey + 7.5);
          c.hitRegions.push({ kind: "errorRow", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, text: errMsg, rect: { x: x + 10, y: ey, width: w - 20, height: 16 } });
          curY += 18;
        }
      }

      for (const [sym, se] of extraCardSymbolRows(activeTabObj, ce, definedSyms)) {
        const valLeft = drawTelemetryValue(ctx, compactValueText(se.formatted), x + w - 12, curY + 9, t) - 4;
        ctx.fillStyle = activeTabObj.fidelity.kind === "plugin" ? t.accent : t.inkSecondary;
        drawFormattedMath(ctx, sym, x + 12, curY + 9, Math.max(40, valLeft - x - 18), FONT_MONO_SEMIBOLD);
        c.hitRegions.push({ kind: "valueXray", cardId: card.id, tabId: activeTabObj.id, symbol: sym, rect: { x: valLeft, y: curY, width: x + w - 11 - valLeft, height: 19 } });
        if (c.isHovered || c.isSelected) drawPortSocket(ctx, x + w, curY + 9, 3.5, c.isSelected ? t.accent : t.cardBg, t.accent, 1.4);
        c.hitRegions.push({ kind: "outHandle", cardId: card.id, tabId: activeTabObj.id, symbol: sym, rect: { x: x + w - 10, y: curY, width: 20, height: 19 } });
        curY += rowH;
      }

      if (c.isHovered || c.isSelected) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("+ add equation", x + 12, curY + 5); }
      c.hitRegions.push({ kind: "addLine", cardId: card.id, tabId: activeTabObj.id, rect: { x: x + 8, y: curY - 2, width: 96, height: 18 } });
    }

    const activePlot = state.cardPlots.get(card.id) ?? axisSeriesToPlotData(card, ce, state.plotCursorX?.get(card.id));
    if (activePlot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, activePlot, t);
      c.hitRegions.push({ kind: "plot", cardId: card.id, symbol: activePlot.inputSymbol, rect: plotRect });
    }
    const pts = ce?.telemetry.sparkline ?? [];
    if (!activePlot && (pts.length >= 2 || state.lens === "time")) {
      const sh = state.lens === "time" ? 22 : 14, sx = x + 12, sy = y + h - sh - 6, sw = w - 24;
      if (pts.length >= 2) {
        ctx.beginPath(); pts.forEach((v, idx) => { const px = sx + (idx / (pts.length - 1)) * sw, py = sy + sh - v * sh; if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        ctx.strokeStyle = t.accent; ctx.lineWidth = 1.6; ctx.stroke();
      } else { ctx.fillStyle = t.inkSubtle; ctx.font = FONT_SMALL; ctx.fillText("steady-state (select Sequence case for time trace)", sx, sy + 10); }
    }
    ctx.restore();
  }

  if (card.visual?.type === "view" && state.globalPlanes[2] && card.planes[2]?.visible) {
    const vk = card.visual.viewKind;
    if (vk.kind === "feasibleMap2D") {
      const vx = x + 6, vy = y + 36, vw = Math.max(20, w - 12), vh = Math.max(20, h - 42), cached = state.viewMapCache?.get(card.id);
      if (cached) {
        ctx.save(); roundRect(ctx, vx, vy, vw, vh, 5); ctx.clip(); ctx.drawImage(cached.offscreen, vx, vy, vw, vh);
        const cur = state.map2dCursors?.get(card.id); if (cur) drawMap2DCrosshair(ctx, vx, vy, vw, vh, cached.res, cur.x, cur.y); ctx.restore();
      } else { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Feasible map unavailable", vx + vw / 2, vy + vh / 2); ctx.textAlign = "left"; }
      c.hitRegions.push({ kind: "map2d", cardId: card.id, rect: { x: vx, y: vy, width: vw, height: vh } });
    } else if (vk.kind === "blueprint2D") drawSankeyViewCard(ctx, x, y, w, h, state.doc, state.snap, t, card, c.hitRegions);
  }

  if (state.globalPlanes[1] && card.planes[1]?.visible && card.markup.length > 0) {
    ctx.save(); ctx.globalAlpha *= card.planes[1].opacity; ctx.lineCap = "round"; ctx.lineJoin = "round";
    const inkH = Math.max(1, h);
    for (const stroke of card.markup) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath(); stroke.points.forEach((p, idx) => { if (idx === 0) ctx.moveTo(x + p.u * w, y + p.v * inkH); else ctx.lineTo(x + p.u * w, y + p.v * inkH); });
      ctx.strokeStyle = stroke.color; ctx.lineWidth = stroke.width; ctx.stroke();
    }
    ctx.restore();
  }

  if (c.isSelected || c.isHovered) {
    ctx.strokeStyle = t.inkSubtle; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x + w - 9, y + h - 3); ctx.lineTo(x + w - 3, y + h - 9); ctx.moveTo(x + w - 5, y + h - 3); ctx.lineTo(x + w - 3, y + h - 5); ctx.stroke();
    c.hitRegions.push({ kind: "resize", cardId: card.id, rect: { x: x + w - 14, y: y + h - 14, width: 16, height: 16 } });
  }
}
