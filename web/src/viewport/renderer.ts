import type {
  Card,
  CardEval,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  LinkEval,
  Point2D,
  Rect,
  SymbolEval,
} from "../engine/generated/index.ts";
import { activeTabOf, parseAssignSym } from "../state.ts";
import { compactValueText, drawEquationText } from "./mathFormat.ts";
import {
  drawCardSweepPlot,
  drawDraftingGrid,
  drawMinimap,
  drawProbeHud,
  drawRadialPieMenu,
  type Camera,
  type CardPlotData,
  type PieMenuState,
  type ProbeHudState,
} from "./overlays.ts";
import {
  computeSubsystemHulls,
  drawArrowhead,
  drawCardSemanticPlate,
  drawRoundedPolyline,
  drawSubsystemFlowBundles,
  drawSubsystemHull,
  segmentIntersectsRect,
} from "./semanticZoom.ts";
import {
  FONT_MONO_BOLD,
  FONT_SANS,
  FONT_SMALL,
  FONT_SMALL_BOLD,
  drawRightBadge,
  getTheme,
  roundRect,
  subsystemCode,
  truncateToWidth,
  type ShadingLens,
  type ThemeId,
  type ThemeMode,
  type ThemePalette,
} from "./theme.ts";

export type { Camera, CardPlotData, PieMenuState, ProbeHudState, ShadingLens, ThemeId, ThemeMode };

export interface HitRegion {
  kind:
    | "title" | "count" | "tab" | "addTab" | "line" | "addLine" | "scrub" | "gate"
    | "outHandle" | "inHandle" | "resize" | "link" | "plot" | "subsystem" | "subsystemHeader" | "bundle" | "csvBadge";
  cardId: string;
  subsystemTag?: string;
  bundleKey?: string;
  linkIds?: string[];
  tabId?: string;
  linkId?: string;
  lineIndex?: number;
  symbol?: string;
  rect: Rect;
}

export interface DraftLinkState {
  fromCardId: string;
  fromSymbol: string;
  startWorld: Point2D;
  cursorWorld: Point2D;
  snappedTarget?: { cardId: string; symbol: string; point: Point2D } | null;
}

export interface GrabAxisState {
  axis: "none" | "x" | "y";
  originWorld: Point2D;
}

export interface AlignGuides {
  x?: number;
  y?: number;
}

export interface RenderState {
  doc: Document;
  snap: EvaluatedSnapshot;
  baselineSnap: EvaluatedSnapshot | null;
  deltaAlpha?: number;
  nowMs?: number;
  isDragging?: boolean;
  dragGhosts?: Rect[] | null;
  proposalPreviewActive?: boolean;
  proposalGhostRects?: Rect[];
  camera: Camera;
  theme: ThemeMode;
  selectedCardIds: Set<string>;
  selectedLinkId: string | null;
  hoveredCardId: string | null;
  hoveredSubsystemTag?: string | null;
  hoveredBundleKey?: string | null;
  selectedBundleLinkIds?: string[] | null;
  gateFlipRipples?: Map<string, { startMs: number; pass: boolean }>;
  shadowPrices?: Map<string, number> | null;
  previewMutedCards?: Set<string> | null;
  impact: ImpactGraph | null;
  activeTag: string | null;
  globalPlanes: [boolean, boolean, boolean];
  lens: ShadingLens;
  blinkActive: boolean;
  marquee: Rect | null;
  draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null;
  alignGuides: AlignGuides | null;
  proposalCardIds: Set<string>;
  cardPlots: Map<string, CardPlotData>;
  plotCursorX?: Map<string, number>;
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  imageCache: Map<string, HTMLImageElement>;
  showMinimap?: boolean;
}

export const LITERAL_SCRUB_RE =
  /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(:=|=)\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?:\s*(±|\+-)\s*((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?%?))?\s*([A-Za-z°µμΩ%$][A-Za-z0-9°µμΩ%$²³·/*^()_-]*)?\s*$/;

interface PortAnchors {
  out: Map<string, Point2D>;
  in: Map<string, Point2D>;
}

function drawDivider(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
  fill: string, stroke?: string, lineWidth = 1,
): void {
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function drawPortSocket(
  ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string, stroke: string, lw: number,
): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke();
}

function drawCornerReticle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  const pad = 4, arm = 7, cr = r + pad;
  const lx = x - pad, rx = x + w + pad, ty = y - pad, by = y + h + pad;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.lineCap = "round";
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[lx, ty, 1, 1], [rx, ty, -1, 1], [lx, by, 1, -1], [rx, by, -1, -1]]) {
    ctx.moveTo(cx, cy + dy * (cr + arm));
    ctx.lineTo(cx, cy + dy * cr);
    ctx.quadraticCurveTo(cx, cy, cx + dx * cr, cy);
    ctx.lineTo(cx + dx * (cr + arm), cy);
  }
  ctx.stroke();
  ctx.restore();
}

function drawDashedGuide(
  ctx: CanvasRenderingContext2D, color: string, width: number, dash: [number, number],
  lines: Array<[number, number, number, number]>,
): void {
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of lines) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.stroke();
  ctx.restore();
}

function cardFrameStyle(
  t: ThemePalette,
  opts: { isSelected: boolean; lens: ShadingLens; blinkChanged: boolean; isUpstream: boolean; isDownstream: boolean },
  hasFail: boolean,
  worstMargin: number | null,
): { border: string; lineWidth: number; alpha: number } {
  if (opts.isSelected) return { border: t.cardSelectedBorder, lineWidth: 1.5, alpha: 1 };
  if (opts.lens === "margin" && worstMargin !== null) {
    return hasFail || worstMargin < 0 ? { border: t.failFg, lineWidth: 2.0, alpha: 1 }
      : worstMargin < 15 ? { border: t.amberFg, lineWidth: 1.8, alpha: 1 }
      : { border: t.passFg, lineWidth: 1.6, alpha: 1 };
  }
  if (opts.blinkChanged) return { border: t.amberFg, lineWidth: 1.4, alpha: 0.72 };
  if (hasFail) return { border: t.failFg, lineWidth: 1.15, alpha: 0.45 };
  if (opts.isUpstream) return { border: t.amberFg, lineWidth: 1.25, alpha: 0.6 };
  if (opts.isDownstream) return { border: t.accent, lineWidth: 1.25, alpha: 0.6 };
  return { border: t.cardBorder, lineWidth: 1, alpha: 1 };
}

export function axisSeriesToPlotData(
  card: Card | undefined,
  ce: CardEval | undefined,
  cursorX?: number,
): CardPlotData | undefined {
  if (!ce) return undefined;
  for (const [sym, se] of Object.entries(ce.symbols)) {
    if (se.value.kind !== "axisSeries" || se.value.xValues.length < 2 || se.value.values.length < 2) continue;
    const { xValues: xs, values: ys } = se.value;
    let limitY: number | undefined;
    let limitOp: "<=" | ">=" | undefined;
    const tab = activeTabOf(card, ce);
    const symStem = sym.toLowerCase();
    for (const g of ce.gates) {
      const raw = tab?.lines[g.lineIndex] ?? g.raw;
      const gm = raw.match(/(<=|>=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)/);
      if (!gm) continue;
      if (raw.slice(0, raw.indexOf(gm[1])).toLowerCase().includes(symStem) || ce.gates.length === 1) {
        limitOp = gm[1] as "<=" | ">=";
        limitY = Number(gm[2]);
        break;
      }
    }
    return {
      inputCardId: ce.cardId,
      inputSymbol: se.value.axis || "x",
      inputUnit: se.value.xUnit ?? "",
      outputLabel: se.value.label || sym,
      outputUnit: se.value.unit ?? "",
      isSeries: true,
      xs, ys,
      currentX: cursorX !== undefined ? cursorX : xs[xs.length - 1],
      minX: xs[0], maxX: xs[xs.length - 1],
      limitY, limitOp,
    };
  }
  return undefined;
}

export function computeCardHeight(card: Card, ce: CardEval | undefined, hasPlot = false): number {
  let h = 42;
  if (card.model) {
    const tab = activeTabOf(card, ce);
    if (card.model.tabs.length > 1) h += 25;
    if (tab) h += tab.lines.length * 25 + 16;
    if (ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot || Boolean(axisSeriesToPlotData(card, ce))) h += 96;
  return Math.max(card.bounds.height, h);
}

/** Immediate-mode Canvas2D scene graph renderer. */
export function renderCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState,
): HitRegion[] {
  const { doc, snap, camera } = state;
  const theme = getTheme(state.theme).palette;
  const hitRegions: HitRegion[] = [];

  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);
  drawDraftingGrid(ctx, width, height, camera, theme);

  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  if (state.alignGuides) {
    const lines: Array<[number, number, number, number]> = [];
    if (state.alignGuides.x !== undefined) lines.push([state.alignGuides.x, -5000, state.alignGuides.x, 5000]);
    if (state.alignGuides.y !== undefined) lines.push([-5000, state.alignGuides.y, 5000, state.alignGuides.y]);
    drawDashedGuide(ctx, "#ec4899", 1 / camera.zoom, [4 / camera.zoom, 3 / camera.zoom], lines);
  }
  if (state.grabAxis && state.grabAxis.axis !== "none") {
    const { x: ox, y: oy } = state.grabAxis.originWorld;
    const isX = state.grabAxis.axis === "x";
    drawDashedGuide(
      ctx, isX ? "#ef4444" : "#22c55e", 1.2 / camera.zoom, [6 / camera.zoom, 4 / camera.zoom],
      [isX ? [ox - 5000, oy, ox + 5000, oy] : [ox, oy - 5000, ox, oy + 5000]],
    );
  }

  // Cache card heights & port anchors once per frame
  const cardHeights = new Map<string, number>();
  const portAnchors = new Map<string, PortAnchors>();
  const cardAabbs: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id];
    const ch = computeCardHeight(card, ce, state.cardPlots.has(card.id));
    cardHeights.set(card.id, ch);
    portAnchors.set(card.id, computeCardPortAnchors(card, ce));
    cardAabbs.push({ id: card.id, x: card.bounds.x, y: card.bounds.y, w: card.bounds.width, h: ch });
  }
  const getCardHeight = (c: Card): number => cardHeights.get(c.id) ?? c.bounds.height;

  const linkEvalMap = new Map<string, LinkEval>(snap.links.map((le) => [le.linkId, le]));
  const upstreamSet = new Set(state.impact?.upstream ?? []);
  const downstreamSet = new Set(state.impact?.downstream ?? []);
  const focusId = state.impact?.focusCardId ?? null;

  // Semantic Zoom LOD: 0 (>=0.56 full), 1 (0.32..0.56 plates), 2 (<0.32 constellation)
  const lod: 0 | 1 | 2 = camera.zoom < 0.32 ? 2 : camera.zoom < 0.56 ? 1 : 0;
  const hulls = computeSubsystemHulls(doc, snap, state.cardPlots, getCardHeight);
  const hullByTag = new Map(hulls.map((h) => [h.tag, h]));

  // 0. Architectural Subsystem Hulls
  if (hulls.length >= 2) {
    const focusSub = state.hoveredSubsystemTag ?? null;
    const connectedSubs = new Set<string>();
    if (focusSub) {
      connectedSubs.add(focusSub);
      for (const link of Object.values(doc.links)) {
        const ft = doc.cards[link.from.cardId]?.tags[0];
        const tt = doc.cards[link.to.cardId]?.tags[0];
        if (ft === focusSub && tt) connectedSubs.add(tt);
        if (tt === focusSub && ft) connectedSubs.add(ft);
      }
    }
    for (const hull of hulls) {
      const isSelectedHull = hull.cardIds.length > 0 && hull.cardIds.every((id) => state.selectedCardIds.has(id));
      drawSubsystemHull(ctx, hull, doc, snap, state.cardPlots, getCardHeight, {
        theme, zoom: camera.zoom, lod,
        dimmed: (state.activeTag !== null && state.activeTag !== hull.tag) || (lod === 2 && focusSub !== null && !connectedSubs.has(hull.tag)),
        isSelected: isSelectedHull,
        isHovered: state.hoveredSubsystemTag === hull.tag,
        selectedCardIds: state.selectedCardIds,
        upstreamSet, downstreamSet,
        gateFlipRipples: state.gateFlipRipples,
        shadowPrices: state.shadowPrices,
        previewMutedCards: state.previewMutedCards,
        hitRegions,
      });
    }
  }

  // 1. Bezier & Obstacle-Avoiding Channel Links
  const hoverId = !state.isDragging ? state.hoveredCardId : null;
  let laneCounter = 0;
  for (const link of Object.values(doc.links)) {
    if (lod === 2 && hulls.length >= 2) break;
    const fromCard = doc.cards[link.from.cardId];
    const toCard = doc.cards[link.to.cardId];
    if (!fromCard || !toCard) continue;

    const fromTag = fromCard.tags[0] ?? null;
    const toTag = toCard.tags[0] ?? null;
    const isCrossSubsystem = Boolean(hulls.length >= 2 && fromTag && toTag && fromTag !== toTag);
    const start =
      (link.from.anchor === "symbol" && portAnchors.get(fromCard.id)?.out.get(link.from.symbol)) ||
      { x: fromCard.bounds.x + fromCard.bounds.width, y: fromCard.bounds.y + getCardHeight(fromCard) * 0.5 };
    const end =
      (link.to.anchor === "symbol" && portAnchors.get(toCard.id)?.in.get(link.to.symbol)) ||
      { x: toCard.bounds.x, y: toCard.bounds.y + getCardHeight(toCard) * 0.5 };

    const le = linkEvalMap.get(link.id);
    const isLinkSelected = state.selectedLinkId === link.id;
    const isHighlighted =
      isLinkSelected ||
      (focusId !== null && (fromCard.id === focusId || toCard.id === focusId || upstreamSet.has(fromCard.id) || downstreamSet.has(toCard.id)));
    const isHover1Hop = hoverId !== null && (fromCard.id === hoverId || toCard.id === hoverId);
    const softenByHover = hoverId !== null && !isHover1Hop && !isHighlighted;
    const dimByFocus = focusId !== null && !isHighlighted;
    const dimByTag = state.activeTag !== null && !fromCard.tags.includes(state.activeTag) && !toCard.tags.includes(state.activeTag);

    const blockers = cardAabbs.filter(
      (b) => b.id !== fromCard.id && b.id !== toCard.id && segmentIntersectsRect(start.x, start.y, end.x, end.y, b.x - 10, b.y - 10, b.w + 20, b.h + 20),
    );

    ctx.save();
    const isProvenance = link.kind.type === "provenance";
    const baseAlpha = lod === 1 && !isHighlighted ? (isCrossSubsystem ? 0.34 : 0.2) : isProvenance ? 0.6 : 0.92;
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.1 : link.muted ? 0.25 : isHover1Hop ? 0.98 : softenByHover ? 0.28 : baseAlpha;

    const isErr = le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle";
    const stroke = isLinkSelected ? theme.ink
      : isErr ? theme.failFg
      : focusId && (toCard.id === focusId || upstreamSet.has(fromCard.id)) ? theme.amberFg
      : focusId && (fromCard.id === focusId || downstreamSet.has(toCard.id)) ? theme.accent
      : isHover1Hop ? (toCard.id === hoverId ? theme.amberFg : theme.accent)
      : isProvenance ? theme.inkSubtle
      : theme.linkDefault;

    ctx.strokeStyle = stroke;
    const screenW = isLinkSelected ? 2.4 : isHover1Hop ? (isHighlighted ? 2.6 : 2.0) : isHighlighted ? 1.9 : isProvenance ? 1.15 : 1.3;
    ctx.lineWidth = lod === 0 ? screenW : screenW / camera.zoom;
    if (link.muted) ctx.setLineDash([5, 4]);
    else if (isProvenance) ctx.setLineDash([4, 4]);

    let midpoint: Point2D;
    if (isProvenance) {
      const handle = Math.max(48, Math.min(200, Math.abs(end.x - start.x) * 0.44));
      const cp1 = { x: start.x + handle, y: start.y }, cp2 = { x: end.x - handle, y: end.y };
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);
      ctx.stroke();
      midpoint = {
        x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
        y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
      };
    } else if (blockers.length > 0 || end.x - start.x < 44) {
      const topY = blockers.length > 0
        ? Math.min(...blockers.map((b) => b.y)) - 22
        : Math.min(fromCard.bounds.y, toCard.bounds.y) - 22;
      const botY = blockers.length > 0
        ? Math.max(...blockers.map((b) => b.y + b.h)) + 22
        : Math.max(fromCard.bounds.y + getCardHeight(fromCard), toCard.bounds.y + getCardHeight(toCard)) + 22;
      const avgY = (start.y + end.y) * 0.5;
      const channelY = (Math.abs(avgY - topY) <= Math.abs(botY - avgY) ? topY : botY) + ((laneCounter++ % 5) - 2) * 8;
      const stubOut = start.x + 22, stubIn = end.x - 22;
      drawRoundedPolyline(ctx, [start, { x: stubOut, y: start.y }, { x: stubOut, y: channelY }, { x: stubIn, y: channelY }, { x: stubIn, y: end.y }, end], 8);
      ctx.stroke();
      midpoint = { x: (stubOut + stubIn) * 0.5, y: channelY };
    } else if (Math.abs(end.y - start.y) < 3) {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      midpoint = { x: (start.x + end.x) * 0.5, y: start.y };
    } else {
      const laneShift = ((laneCounter++ % 7) - 3) * 9;
      const busX = Math.max(start.x + 18, Math.min(end.x - 18, (start.x + end.x) * 0.5 + laneShift));
      drawRoundedPolyline(ctx, [start, { x: busX, y: start.y }, { x: busX, y: end.y }, end], 8);
      ctx.stroke();
      midpoint = { x: busX, y: (start.y + end.y) * 0.5 };
    }
    const shouldPulse = !isProvenance && !link.muted && !dimByFocus && !dimByTag &&
      (isHover1Hop || isHighlighted || state.selectedCardIds.has(fromCard.id) || state.selectedCardIds.has(toCard.id) || Boolean(state.scrubLabel) || state.baselineSnap !== null);
    if (shouldPulse) {
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = isErr ? theme.failFg
        : (focusId && (toCard.id === focusId || upstreamSet.has(fromCard.id))) || (hoverId && toCard.id === hoverId) ? theme.amberFg
        : theme.accent;
      ctx.lineWidth = (lod === 0 ? screenW : screenW / camera.zoom) + 0.5;
      ctx.setLineDash([3, 14]);
      ctx.lineDashOffset = -((state.nowMs ?? 0) * 0.028);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);

    if (lod === 0 || isHighlighted || (lod === 1 && isCrossSubsystem)) {
      const s = lod === 0 ? 1 : 1 / camera.zoom;
      ctx.fillStyle = stroke;
      ctx.beginPath(); ctx.arc(start.x, start.y, 2.8 * s, 0, Math.PI * 2); ctx.fill();
      drawArrowhead(ctx, end.x, end.y, 0, 7.3 * s, 0.47);
    }

    if (lod === 0 || isLinkSelected) {
      const label = le?.formatted && le.formatted !== "—" ? compactValueText(le.formatted) : "·";
      const isEmphasized = isLinkSelected || isHighlighted || isErr;
      ctx.font = isEmphasized ? FONT_MONO_BOLD : FONT_SMALL;
      const pw = Math.max(isEmphasized ? 24 : 20, ctx.measureText(label).width + (isEmphasized ? 12 : 9));
      const ph = isEmphasized ? 18 : 15;
      const px = midpoint.x - pw / 2, py = midpoint.y - ph / 2;
      ctx.save();
      if (!isEmphasized) ctx.globalAlpha *= 0.8;
      drawPill(
        ctx, px, py, pw, ph, ph / 2,
        isLinkSelected ? theme.ink : isErr ? theme.failBg : theme.linkPillBg,
        isLinkSelected ? theme.ink : isEmphasized ? theme.cardBorder : theme.divider,
      );
      ctx.fillStyle = isLinkSelected ? theme.cardBg : isErr ? theme.failFg : isEmphasized ? theme.ink : theme.inkMuted;
      ctx.textBaseline = "middle";
      ctx.fillText(label, px + (isEmphasized ? 6 : 4.5), py + ph / 2);
      ctx.restore();
      hitRegions.push({ kind: "link", cardId: fromCard.id, linkId: link.id, rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 } });
    }
    ctx.restore();
  }

  // 1b. Draft wire + magnetic port snap ring & pill
  if (state.draftLink) {
    const dl = state.draftLink, targetPt = dl.snappedTarget?.point ?? dl.cursorWorld;
    const handle = Math.max(48, Math.abs(targetPt.x - dl.startWorld.x) * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dl.startWorld.x, dl.startWorld.y);
    ctx.bezierCurveTo(dl.startWorld.x + handle, dl.startWorld.y, targetPt.x - handle, targetPt.y, targetPt.x, targetPt.y);
    ctx.strokeStyle = dl.snappedTarget ? theme.passFg : theme.accent;
    ctx.lineWidth = 2.2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    if (dl.snappedTarget) {
      drawPortSocket(ctx, targetPt.x, targetPt.y, 7, "transparent", theme.passFg, 2);
      drawPortSocket(ctx, targetPt.x, targetPt.y, 3.2, theme.passFg, theme.passFg, 1);
      const pill = `${dl.fromSymbol} → ${dl.snappedTarget.symbol}`;
      ctx.font = FONT_MONO_BOLD;
      drawPill(ctx, targetPt.x + 12, targetPt.y - 20, ctx.measureText(pill).width + 12, 18, 5, theme.passBg, theme.passFg, 1.2);
      ctx.fillStyle = theme.passFg; ctx.textBaseline = "middle";
      ctx.fillText(pill, targetPt.x + 18, targetPt.y - 11);
    }
    ctx.restore();
  }

  // 1c. Cyan Construction Ghosts (drag origins & staged proposal additions)
  for (const g of state.dragGhosts ?? []) drawConstructionGhost(ctx, g);
  for (const g of state.proposalGhostRects ?? []) drawConstructionGhost(ctx, g, "+ NEW");

  // 2. Unified 3-Plane Cards
  if (!(lod === 2 && hulls.length >= 2)) {
    for (const card of Object.values(doc.cards)) {
      const ce = snap.cards[card.id];
      const baseCe = state.baselineSnap?.cards[card.id];
      const isSelected = state.selectedCardIds.has(card.id);
      const isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
      const isUpstream = upstreamSet.has(card.id);
      const isDownstream = downstreamSet.has(card.id);
      const dimByFocus = focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
      const dimByTag = state.activeTag !== null && !card.tags.includes(state.activeTag);
      const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);

      ctx.save();
      ctx.globalAlpha = dimByTag ? 0.14
        : dimByFocus ? 0.24
        : state.blinkActive && !blinkChanged ? 0.5
        : card.muted || ce?.status.state === "muted" ? 0.42
        : state.lens === "margin" && (!ce || ce.gates.length === 0) && !isSelected && !isHovered ? 0.46
        : 1.0;

      let effectiveActiveCount = card.activeCount ?? card.count;
      for (const cid of snap.activeCases) {
        const ov = doc.cases.find((k) => k.id === cid)?.activeCounts[card.id];
        if (ov !== undefined) effectiveActiveCount = ov;
      }

      if (lod === 0) {
        drawCard(ctx, card, ce, baseCe, {
          height: getCardHeight(card), theme, isSelected, isHovered, isUpstream, isDownstream,
          isProposalAffected: state.proposalCardIds.has(card.id),
          proposalPreviewActive: Boolean(state.proposalPreviewActive),
          deltaAlpha: state.deltaAlpha ?? 0,
          effectiveActiveCount,
          plot: state.cardPlots.get(card.id), plotCursorX: state.plotCursorX?.get(card.id),
          lens: state.lens, blinkActive: state.blinkActive, blinkChanged,
          globalPlanes: state.globalPlanes, imageCache: state.imageCache, hitRegions,
        });
      } else {
        drawCardSemanticPlate(ctx, card, ce, getCardHeight(card), {
          theme, zoom: camera.zoom, isSelected, isUpstream, isDownstream, hitRegions,
        });
      }
      ctx.restore();
    }
  }

  // 2b. Bundled Inter-Subsystem Flow Highways at LOD 2
  if (lod === 2 && hulls.length >= 2) {
    drawSubsystemFlowBundles(ctx, doc, hulls, hullByTag, linkEvalMap, theme, camera.zoom, {
      hoveredSubsystemTag: state.hoveredSubsystemTag ?? null,
      hoveredBundleKey: state.hoveredBundleKey ?? null,
      selectedBundleLinkIds: state.selectedBundleLinkIds ?? null,
      previewMutedCards: state.previewMutedCards ?? null,
      hitRegions,
    });
  }

  if (state.marquee) {
    const m = state.marquee;
    ctx.save();
    ctx.fillStyle = "rgba(56, 189, 248, 0.1)";
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1 / camera.zoom;
    ctx.fillRect(m.x, m.y, m.width, m.height);
    ctx.strokeRect(m.x, m.y, m.width, m.height);
    ctx.restore();
  }
  ctx.restore();

  // Screen-space overlays
  if (state.probe) {
    drawProbeHud(ctx, state.probe, state.probe.worldX * camera.zoom + camera.x, state.probe.worldY * camera.zoom + camera.y, width, height);
  }
  if (state.showMinimap && Object.keys(doc.cards).length >= 2) {
    drawMinimap(ctx, doc, snap, state.selectedCardIds, camera, width, height, theme);
  }
  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu);
  if (state.scrubLabel) {
    ctx.save();
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 22;
    drawPill(ctx, width / 2 - tw / 2, 54, tw, 24, 12, "#14171f", "rgba(56, 189, 248, 0.45)");
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(state.scrubLabel, width / 2 - tw / 2 + 11, 66);
    ctx.restore();
  }

  return hitRegions;
}

function computeCardPortAnchors(card: Card, ce: CardEval | undefined): PortAnchors {
  const out = new Map<string, Point2D>();
  const inn = new Map<string, Point2D>();
  const tab = activeTabOf(card, ce);
  if (!card.model || !tab) return { out, in: inn };
  let curY = card.bounds.y + 40 + (card.model.tabs.length > 1 ? 25 : 0);
  for (const line of tab.lines) {
    const sym = parseAssignSym(line);
    if (sym) out.set(sym, { x: card.bounds.x + card.bounds.width, y: curY + 9 });
    const rhs = line.split(/[:=<>≤≥]+/).slice(1).join(" ");
    for (const tok of rhs.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
      if (!inn.has(tok[1])) inn.set(tok[1], { x: card.bounds.x, y: curY + 9 });
    }
    if (sym && !inn.has(sym)) inn.set(sym, { x: card.bounds.x, y: curY + 9 });
    curY += 25;
  }
  return { out, in: inn };
}

function drawConstructionGhost(ctx: CanvasRenderingContext2D, r: Rect, label?: string): void {
  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.setLineDash([6, 4]);
  drawPill(ctx, r.x, r.y, r.width, r.height, 9, "rgba(56, 189, 248, 0.14)", "#38bdf8", 1.6);
  if (label) {
    ctx.setLineDash([]); ctx.font = FONT_MONO_BOLD; ctx.fillStyle = "#38bdf8"; ctx.textBaseline = "top";
    ctx.fillText(label, r.x + 10, r.y + 8);
  }
  ctx.restore();
}

function formatNumericDelta(cur: SymbolEval, base: SymbolEval): string | null {
  const cv = cur.value.kind === "scalar" ? cur.value.value : cur.value.kind === "ensemble" ? cur.value.nominal : NaN;
  const bv = base.value.kind === "scalar" ? base.value.value : base.value.kind === "ensemble" ? base.value.nominal : NaN;
  const cu = "unit" in cur.value ? cur.value.unit : "";
  const bu = "unit" in base.value ? base.value.unit : "";
  if (!Number.isFinite(cv) || !Number.isFinite(bv) || cu !== bu) return null;
  const d = cv - bv;
  const tol = Math.abs(bv) > 1e-30 ? Math.abs(bv) * 0.002 : 1e-15;
  if (Math.abs(d) <= tol) return null;
  const abs = Math.abs(d);
  const numStr = abs >= 100 ? Math.round(abs).toString() : abs >= 10 ? abs.toFixed(1) : Number(abs.toPrecision(2)).toString();
  const unitStr = cu && cu !== "1" ? ` ${cu}` : "";
  return `${d > 0 ? "+" : "−"}${numStr}${unitStr}`;
}

function cardChangedFromBaseline(ce: CardEval | undefined, baseCe: CardEval | undefined): boolean {
  if (!ce || !baseCe) return ce !== baseCe;
  if (ce.gates.length !== baseCe.gates.length) return true;
  for (let i = 0; i < ce.gates.length; i++) if (ce.gates[i].pass !== baseCe.gates[i].pass) return true;
  for (const [k, v] of Object.entries(ce.symbols)) if (baseCe.symbols[k]?.formatted !== v.formatted) return true;
  return false;
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  baseCe: CardEval | undefined,
  opts: {
    height: number;
    theme: ThemePalette;
    isSelected: boolean;
    isHovered: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    isProposalAffected: boolean;
    proposalPreviewActive: boolean;
    deltaAlpha: number;
    effectiveActiveCount: number;
    plot?: CardPlotData;
    plotCursorX?: number;
    lens: ShadingLens;
    blinkActive: boolean;
    blinkChanged: boolean;
    globalPlanes: [boolean, boolean, boolean];
    imageCache: Map<string, HTMLImageElement>;
    hitRegions: HitRegion[];
  },
): void {
  const t = opts.theme;
  const { x, y, width: w } = card.bounds;
  const h = opts.height;
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const domainCode = subsystemCode(card.tags);
  const R = 9;

  ctx.save();
  ctx.shadowColor = t.cardShadow;
  ctx.shadowBlur = opts.isSelected ? 10 : 6;
  ctx.shadowOffsetY = opts.isSelected ? 3 : 2;
  drawPill(ctx, x, y, w, h, R, opts.blinkChanged ? t.cardBgBlink : t.cardBg);
  ctx.restore();

  const worstMargin = ce && ce.gates.length > 0 ? Math.min(...ce.gates.map((g) => g.marginPct ?? (g.pass ? 25 : -25))) : null;
  ctx.save();
  roundRect(ctx, x, y, w, h, R);
  ctx.clip();
  if (opts.lens === "margin" && worstMargin !== null) {
    ctx.fillStyle = hasFail || worstMargin < 0 ? t.failRowWash : worstMargin < 15 ? t.amberBg : t.passRowWash;
    ctx.globalAlpha *= worstMargin >= 0 && worstMargin < 15 ? 0.22 : 0.85;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
  ctx.fillRect(x, y, w, 1);
  ctx.restore();

  if (opts.isProposalAffected) {
    ctx.save();
    ctx.globalAlpha *= opts.proposalPreviewActive ? 0.42 : 0.85;
    ctx.setLineDash([6, 4]);
    drawPill(
      ctx, x - 4, y - 4, w + 8, h + 8, R + 3,
      opts.proposalPreviewActive ? "rgba(56, 189, 248, 0.14)" : "transparent",
      opts.proposalPreviewActive ? "#38bdf8" : t.accent, opts.proposalPreviewActive ? 1.8 : 1.6,
    );
    ctx.restore();
  }

  const frame = cardFrameStyle(t, opts, hasFail, worstMargin);
  ctx.save();
  ctx.globalAlpha *= frame.alpha;
  roundRect(ctx, x, y, w, h, R);
  ctx.strokeStyle = frame.border; ctx.lineWidth = frame.lineWidth; ctx.stroke();
  ctx.restore();

  if (opts.isSelected) drawCornerReticle(ctx, x, y, w, h, R, t.cardSelectedBorder);

  if (opts.globalPlanes[0] && card.planes[0]?.visible) {
    const art = ce?.artifacts?.[0];
    const imgKey = card.visual?.type === "media" ? card.visual.asset : art ? `art:${art.inputHash}:${art.index}` : null;
    const img = imgKey ? opts.imageCache.get(imgKey) : undefined;
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha *= card.planes[0].opacity;
      roundRect(ctx, x + 2, y + 34, w - 4, h - 36, R - 1);
      ctx.clip();
      ctx.drawImage(img, x + 2, y + 34, w - 4, h - 36);
      ctx.restore();
    }
  }

  // Right header avionics annunciators
  let rightCursor = x + w - 10;
  const activeTabObj = activeTabOf(card, ce);
  if (card.muted || ce?.status.state === "muted") rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg, t.divider);
  else if (ce?.status.state === "pendingPlugin") rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PLUG…", t.amberBg, t.amberFg, t.amberFg);
  else if (hasFail) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg);
  else if (hasPass) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg);
  if (activeTabObj?.fidelity.kind === "plugin" && ce?.status.state !== "pendingPlugin") {
    rightCursor = drawRightBadge(ctx, rightCursor - 5, y + 17, "PLUG", t.pillBg, t.accent, t.divider);
  }
  if (card.data?.inlineCsv) {
    const rows = Math.max(0, card.data.inlineCsv.trim().split(/\r?\n/).length - 1);
    const csvRight = rightCursor - 5;
    rightCursor = drawRightBadge(ctx, csvRight, y + 17, `CSV ${rows}r`, t.pillBg, t.inkSecondary, t.divider);
    opts.hitRegions.push({ kind: "csvBadge", cardId: card.id, rect: { x: rightCursor - 2, y: y + 8, width: csvRight - rightCursor + 4, height: 18 } });
  }
  const isDegradedCount = opts.effectiveActiveCount < card.count;
  const countLabel = isDegradedCount ? `${opts.effectiveActiveCount}/${card.count}×` : `${card.count}×`;
  let countX: number;
  if (isDegradedCount) {
    countX = drawRightBadge(ctx, rightCursor - 5, y + 17, countLabel, t.amberBg, t.amberFg);
  } else {
    ctx.font = FONT_MONO_BOLD;
    countX = rightCursor - 7 - ctx.measureText(countLabel).width;
    ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle";
    ctx.fillText(countLabel, countX, y + 17);
  }
  opts.hitRegions.push({ kind: "count", cardId: card.id, rect: { x: countX - 4, y: y + 8, width: rightCursor - countX + 2, height: 18 } });

  // Left header: Engraved monospace domain keycap + 4x4px square status pip + clean title
  let titleLeftX = x + 11;
  const pipColor = hasFail ? t.failFg : hasPass ? t.passFg : t.inkSubtle;
  if (domainCode) {
    ctx.font = '700 9.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
    const keyW = ctx.measureText(domainCode).width + 17;
    drawPill(ctx, titleLeftX, y + 9, keyW, 16, 4, t.pillBg, t.divider);
    ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX + 5, y + 15, 4, 4);
    ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle";
    ctx.fillText(domainCode, titleLeftX + 12, y + 17);
    titleLeftX += keyW + 8;
  } else {
    ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX, y + 15, 4, 4);
    titleLeftX += 10;
  }

  ctx.font = FONT_SANS; ctx.fillStyle = t.ink; ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, card.name, Math.max(40, countX - titleLeftX - 8)), titleLeftX, y + 17);
  opts.hitRegions.push({ kind: "title", cardId: card.id, rect: { x: x + 8, y: y + 4, width: countX - x - 12, height: 26 } });
  drawDivider(ctx, x, y + 34, w, t.divider);

  if (opts.globalPlanes[2] && card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = activeTabObj;

    let curY = y + 34;
    if (card.model.tabs.length > 1) {
      const railH = 24;
      let tx = x + 12;
      for (const tabItem of card.model.tabs) {
        const active = tabItem.id === activeTabId;
        ctx.font = active ? FONT_SMALL_BOLD : FONT_SMALL;
        const tw = ctx.measureText(tabItem.name).width;
        ctx.fillStyle = active ? t.ink : t.inkMuted; ctx.textBaseline = "middle";
        ctx.fillText(tabItem.name, tx, curY + railH / 2);
        if (active) { ctx.fillStyle = t.ink; ctx.fillRect(tx, curY + railH - 1.5, tw, 1.5); }
        opts.hitRegions.push({ kind: "tab", cardId: card.id, tabId: tabItem.id, rect: { x: tx - 4, y: curY + 2, width: tw + 8, height: railH - 2 } });
        tx += tw + 14;
      }
      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL_BOLD; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle";
        ctx.fillText("+", tx, curY + railH / 2);
      }
      opts.hitRegions.push({ kind: "addTab", cardId: card.id, rect: { x: tx - 4, y: curY + 2, width: 18, height: railH - 2 } });
      drawDivider(ctx, x, curY + railH, w, t.divider);
      curY += railH + 6;
    } else {
      curY += 6;
    }

    if (tab) {
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const baseGateByLine = new Map(baseCe?.gates.map((g) => [g.lineIndex, g]) ?? []);
      let deltaChipsDrawn = 0;
      const rowH = 25;
      for (let i = 0; i < tab.lines.length; i++) {
        const line = tab.lines[i];
        const gate = gateByLine.get(i);
        const err = ce?.errors[i];
        const symName = parseAssignSym(line);
        const symEval: SymbolEval | undefined = symName ? ce?.symbols[symName] : undefined;
        const baseSymEval = symName ? baseCe?.symbols[symName] : undefined;
        const isSacred = symName ? card.model.symbols[symName]?.lock === "sacred" : false;
        const isLiteral = LITERAL_SCRUB_RE.test(line);
        const isBoundOverride = symName ? ce?.boundSymbols.includes(symName) : false;

        if (gate) {
          ctx.save();
          roundRect(ctx, x + 1, y + 1, w - 2, h - 2, R - 1);
          ctx.clip();
          ctx.fillStyle = gate.pass ? t.passRowWash : t.failRowWash;
          ctx.fillRect(x + 1, curY - 2, w - 2, rowH - 1);
          ctx.fillStyle = t.divider;
          ctx.fillRect(x + 1, curY - 2, w - 2, 1);
          ctx.restore();
        }

        let badgeLeftX = x + w - 12;
        if (gate) {
          const margin = gate.marginPct != null ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%` : "";
          badgeLeftX = drawRightBadge(ctx, x + w - 10, curY + 9, `${gate.pass ? "✓" : "✕"}${margin}`, gate.pass ? t.passBg : t.failBg, gate.pass ? t.passFg : t.failFg);
          const gaugeW = 30, gx = badgeLeftX - gaugeW - 6, gy = curY + 7;
          drawPill(ctx, gx, gy, gaugeW, 4, 2, t.gaugeTrack);
          const mp = gate.marginPct ?? (gate.pass ? 25 : -25);
          drawPill(ctx, gx, gy, gaugeW * Math.min(1, Math.max(0.16, Math.abs(mp) / 60)), 4, 1.5, !gate.pass ? t.failFg : mp < 15 ? t.amberFg : t.passFg);
          badgeLeftX = gx - 4;
          if (opts.deltaAlpha > 0 && deltaChipsDrawn < 2) {
            const bg = baseGateByLine.get(i);
            if (gate.marginPct != null && bg?.marginPct != null) {
              const dm = gate.marginPct - bg.marginPct;
              if (Math.abs(dm) >= 0.5) {
                ctx.save();
                ctx.globalAlpha *= opts.deltaAlpha;
                badgeLeftX = drawRightBadge(
                  ctx, badgeLeftX - 2, curY + 9,
                  `${dm > 0 ? "+" : "−"}${Math.abs(dm).toFixed(0)}%`,
                  dm > 0 ? t.passBg : t.failBg, dm > 0 ? t.passFg : t.failFg,
                ) - 3;
                ctx.restore();
                deltaChipsDrawn++;
              }
            }
          }
          opts.hitRegions.push({ kind: "gate", cardId: card.id, tabId: tab.id, lineIndex: i, rect: { x: gx, y: curY, width: x + w - 10 - gx, height: 19 } });
        } else if (symEval && symName) {
          const valChanged = opts.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted);
          const badgeLabel = opts.lens === "provenance" && isSacred ? `LOCK ${compact}` : isBoundOverride ? `● ${compact}` : compact;

          if (valChanged || isBoundOverride || (opts.lens === "provenance" && isSacred)) {
            const bg = valChanged ? t.amberBg : isBoundOverride ? t.overrideBg : t.amberBg;
            const fg = valChanged ? t.amberFg : isBoundOverride ? t.overrideFg : t.amberFg;
            badgeLeftX = drawRightBadge(ctx, x + w - 11, curY + 9, badgeLabel, bg, fg);
          } else if (isLiteral && !isSacred) {
            ctx.font = FONT_MONO_BOLD;
            const pw = ctx.measureText(badgeLabel).width + 12;
            const px = x + w - 11 - pw;
            drawPill(ctx, px, curY + 1, pw, 16, 4.5, t.pillBg, opts.isHovered ? t.pillHoverBorder : t.pillBorder);
            ctx.fillStyle = t.ink;
            ctx.textBaseline = "middle";
            ctx.fillText(badgeLabel, px + 6, curY + 9);
            badgeLeftX = px - 2;
          } else {
            ctx.font = FONT_MONO_BOLD;
            const px = x + w - 12 - ctx.measureText(badgeLabel).width;
            ctx.textBaseline = "middle";
            if (compact.includes("±")) {
              const [mainPart, uncPart] = badgeLabel.split("±");
              ctx.fillStyle = t.ink;
              ctx.fillText(mainPart, px, curY + 9);
              ctx.fillStyle = t.inkMuted;
              ctx.fillText(`±${uncPart}`, px + ctx.measureText(mainPart).width, curY + 9);
            } else {
              ctx.fillStyle = t.ink;
              ctx.fillText(badgeLabel, px, curY + 9);
            }
            badgeLeftX = px - 4;
          }

          if (opts.deltaAlpha > 0 && deltaChipsDrawn < 2 && !isLiteral && baseSymEval) {
            const deltaText = formatNumericDelta(symEval, baseSymEval);
            if (deltaText) {
              ctx.save();
              ctx.globalAlpha *= opts.deltaAlpha;
              badgeLeftX = drawRightBadge(ctx, badgeLeftX - 3, curY + 9, deltaText, t.amberBg, t.amberFg) - 3;
              ctx.restore();
              deltaChipsDrawn++;
            }
          }

          if (!isSacred && isLiteral) {
            opts.hitRegions.push({ kind: "scrub", cardId: card.id, tabId: tab.id, lineIndex: i, symbol: symName, rect: { x: badgeLeftX, y: curY, width: x + w - 11 - badgeLeftX, height: 19 } });
          }
          if (opts.isHovered || opts.isSelected) {
            drawPortSocket(ctx, x + w, curY + 9, 3.5, opts.isSelected ? t.accent : t.cardBg, t.accent, 1.4);
          }
          opts.hitRegions.push({ kind: "outHandle", cardId: card.id, tabId: tab.id, lineIndex: i, symbol: symName, rect: { x: x + w - 10, y: curY, width: 20, height: 19 } });
        }

        if (opts.isHovered && symName) {
          drawPortSocket(ctx, x, curY + 9, 4, t.cardBg, t.inkMuted, 1.2);
          opts.hitRegions.push({ kind: "inHandle", cardId: card.id, tabId: tab.id, lineIndex: i, symbol: symName, rect: { x: x - 10, y: curY, width: 20, height: 19 } });
        }

        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        drawEquationText(ctx, line, x + 12, curY + 9, maxTextW, {
          theme: t, isError: Boolean(err), isDerived: !isLiteral && !gate, isLiteral, isProvenance: opts.lens === "provenance",
        });
        opts.hitRegions.push({ kind: "line", cardId: card.id, tabId: tab.id, lineIndex: i, rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH } });
        curY += rowH;
      }

      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle";
        ctx.fillText("+ add equation", x + 12, curY + 5);
      }
      opts.hitRegions.push({ kind: "addLine", cardId: card.id, tabId: tab.id, rect: { x: x + 8, y: curY - 2, width: 96, height: 18 } });
    }

    const activePlot = opts.plot ?? axisSeriesToPlotData(card, ce, opts.plotCursorX);
    if (activePlot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, activePlot, t);
      opts.hitRegions.push({ kind: "plot", cardId: card.id, symbol: activePlot.inputSymbol, rect: plotRect });
    }

    const pts = ce?.telemetry.sparkline ?? [];
    if (!activePlot && (pts.length >= 2 || opts.lens === "time")) {
      const sh = opts.lens === "time" ? 22 : 14, sx = x + 12, sy = y + h - sh - 6, sw = w - 24;
      if (pts.length >= 2) {
        ctx.beginPath();
        pts.forEach((v, idx) => { const px = sx + (idx / (pts.length - 1)) * sw, py = sy + sh - v * sh; if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        ctx.strokeStyle = t.accent; ctx.lineWidth = 1.6; ctx.stroke();
      } else {
        ctx.fillStyle = t.inkSubtle; ctx.font = FONT_SMALL;
        ctx.fillText("steady-state (select Sequence case for time trace)", sx, sy + 10);
      }
    }
    ctx.restore();
  }

  if (opts.globalPlanes[1] && card.planes[1]?.visible && card.markup.length > 0) {
    ctx.save();
    ctx.globalAlpha *= card.planes[1].opacity;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const stroke of card.markup) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      stroke.points.forEach((p, idx) => { if (idx === 0) ctx.moveTo(x + p.u * w, y + p.v * h); else ctx.lineTo(x + p.u * w, y + p.v * h); });
      ctx.strokeStyle = stroke.color; ctx.lineWidth = stroke.width; ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.isSelected || opts.isHovered) {
    ctx.strokeStyle = t.inkSubtle; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w - 9, y + h - 3); ctx.lineTo(x + w - 3, y + h - 9);
    ctx.moveTo(x + w - 5, y + h - 3); ctx.lineTo(x + w - 3, y + h - 5);
    ctx.stroke();
    opts.hitRegions.push({ kind: "resize", cardId: card.id, rect: { x: x + w - 14, y: y + h - 14, width: 16, height: 16 } });
  }
}
