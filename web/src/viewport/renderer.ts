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
    | "title"
    | "count"
    | "tab"
    | "addTab"
    | "line"
    | "addLine"
    | "scrub"
    | "gate"
    | "outHandle"
    | "inHandle"
    | "resize"
    | "link"
    | "plot"
    | "subsystem"
    | "subsystemHeader"
    | "bundle";
  cardId: string;
  subsystemTag?: string;
  bundleKey?: string;
  linkIds?: string[];
  tabId?: string;
  linkId?: string;
  lineIndex?: number;
  symbol?: string;
  rect: Rect; // world space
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
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  imageCache: Map<string, HTMLImageElement>;
  showMinimap?: boolean;
}

export const LITERAL_SCRUB_RE =
  /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(:=|=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)(?:\s*(±|\+-)\s*([\d.]+%?))?\s*([A-Za-z°/%^*0-9\s]*)$/;

interface PortAnchors {
  out: Map<string, Point2D>;
  in: Map<string, Point2D>;
}

function axisSeriesToPlotData(ce: CardEval | undefined): CardPlotData | undefined {
  if (!ce) return undefined;
  for (const [sym, se] of Object.entries(ce.symbols)) {
    if (se.value.kind === "axisSeries" && se.value.xValues.length >= 2 && se.value.values.length >= 2) {
      const xs = se.value.xValues;
      const ys = se.value.values;
      return {
        inputCardId: ce.cardId,
        inputSymbol: se.value.axis || "x",
        inputUnit: se.value.xUnit ?? "",
        outputLabel: se.value.label || `${sym}${se.value.unit ? ` (${se.value.unit})` : ""}`,
        xs,
        ys,
        currentX: xs[xs.length - 1],
        minX: xs[0],
        maxX: xs[xs.length - 1],
      };
    }
  }
  return undefined;
}

export function computeCardHeight(card: Card, ce: CardEval | undefined, hasPlot = false): number {
  let h = 42;
  if (card.model) {
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
    if (card.model.tabs.length > 0) h += 25;
    if (tab) h += tab.lines.length * 25 + 16;
    if (ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot || Boolean(axisSeriesToPlotData(ce))) h += 96;
  return Math.max(card.bounds.height, h);
}

/**
 * Immediate-mode Canvas2D scene graph renderer.
 */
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
    ctx.save();
    ctx.strokeStyle = "#ec4899";
    ctx.lineWidth = 1 / camera.zoom;
    ctx.setLineDash([4 / camera.zoom, 3 / camera.zoom]);
    if (state.alignGuides.x !== undefined) {
      ctx.beginPath();
      ctx.moveTo(state.alignGuides.x, -5000);
      ctx.lineTo(state.alignGuides.x, 5000);
      ctx.stroke();
    }
    if (state.alignGuides.y !== undefined) {
      ctx.beginPath();
      ctx.moveTo(-5000, state.alignGuides.y);
      ctx.lineTo(5000, state.alignGuides.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (state.grabAxis && state.grabAxis.axis !== "none") {
    ctx.save();
    ctx.lineWidth = 1.2 / camera.zoom;
    ctx.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
    ctx.strokeStyle = state.grabAxis.axis === "x" ? "#ef4444" : "#22c55e";
    ctx.beginPath();
    if (state.grabAxis.axis === "x") {
      ctx.moveTo(state.grabAxis.originWorld.x - 5000, state.grabAxis.originWorld.y);
      ctx.lineTo(state.grabAxis.originWorld.x + 5000, state.grabAxis.originWorld.y);
    } else {
      ctx.moveTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y - 5000);
      ctx.lineTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y + 5000);
    }
    ctx.stroke();
    ctx.restore();
  }

  const portAnchors = new Map<string, PortAnchors>();
  for (const card of Object.values(doc.cards)) {
    portAnchors.set(card.id, computeCardPortAnchors(card, snap.cards[card.id]));
  }

  const linkEvalMap = new Map<string, LinkEval>();
  for (const le of snap.links) linkEvalMap.set(le.linkId, le);

  const upstreamSet = new Set(state.impact?.upstream ?? []);
  const downstreamSet = new Set(state.impact?.downstream ?? []);
  const focusId = state.impact?.focusCardId ?? null;

  // Semantic Zoom LOD:
  // LOD 0 (zoom >= 0.56): Full equations & tabs
  // LOD 1 (0.32 <= zoom < 0.56): Swiss Architectural Plates (title + primary KPI + gate strip)
  // LOD 2 (zoom < 0.32): System-of-Systems Constellation (bold Subsystem Hulls + bundled inter-subsystem flows)
  const lod: 0 | 1 | 2 = camera.zoom < 0.32 ? 2 : camera.zoom < 0.56 ? 1 : 0;
  const hulls = computeSubsystemHulls(doc, snap, state.cardPlots, computeCardHeight);
  const hullByTag = new Map(hulls.map((h) => [h.tag, h]));

  // 0. Architectural Subsystem Hulls (background layer; at LOD 2 they show live 2-line mini-cards + budget rollups)
  if (hulls.length >= 2) {
    // Compute connected subsystems for zero-click supply-chain spotlight when hovering a hull or bundle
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
      const isSelectedHull =
        hull.cardIds.length > 0 && hull.cardIds.every((id) => state.selectedCardIds.has(id));
      const dimByHover = lod === 2 && focusSub !== null && !connectedSubs.has(hull.tag);
      drawSubsystemHull(ctx, hull, doc, snap, state.cardPlots, computeCardHeight, {
        theme,
        zoom: camera.zoom,
        lod,
        dimmed: (state.activeTag !== null && state.activeTag !== hull.tag) || dimByHover,
        isSelected: isSelectedHull,
        isHovered: state.hoveredSubsystemTag === hull.tag,
        selectedCardIds: state.selectedCardIds,
        upstreamSet,
        downstreamSet,
        gateFlipRipples: state.gateFlipRipples,
        shadowPrices: state.shadowPrices,
        previewMutedCards: state.previewMutedCards,
        hitRegions,
      });
    }
  }

  // Precompute card AABBs once for fast (<0.05ms) obstacle-avoiding wire routing
  const cardAabbs: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const c of Object.values(doc.cards)) {
    cardAabbs.push({
      id: c.id,
      x: c.bounds.x,
      y: c.bounds.y,
      w: c.bounds.width,
      h: computeCardHeight(c, snap.cards[c.id], state.cardPlots.has(c.id)),
    });
  }

  // 1. Bezier & Obstacle-Avoiding Channel Links (with semantic LOD decluttering)
  let laneCounter = 0;
  for (const link of Object.values(doc.links)) {
    const fromCard = doc.cards[link.from.cardId];
    const toCard = doc.cards[link.to.cardId];
    if (!fromCard || !toCard) continue;

    const fromTag = fromCard.tags[0] ?? null;
    const toTag = toCard.tags[0] ?? null;
    const isCrossSubsystem = Boolean(hulls.length >= 2 && fromTag && toTag && fromTag !== toTag);

    // At LOD 2, all links are represented cleanly by bundled inter-subsystem highways.
    if (lod === 2 && hulls.length >= 2) continue;

    const fromH = computeCardHeight(fromCard, snap.cards[fromCard.id], state.cardPlots.has(fromCard.id));
    const toH = computeCardHeight(toCard, snap.cards[toCard.id], state.cardPlots.has(toCard.id));
    const start =
      (link.from.anchor === "symbol" && portAnchors.get(fromCard.id)?.out.get(link.from.symbol)) || {
        x: fromCard.bounds.x + fromCard.bounds.width,
        y: fromCard.bounds.y + fromH * 0.5,
      };
    const end =
      (link.to.anchor === "symbol" && portAnchors.get(toCard.id)?.in.get(link.to.symbol)) || {
        x: toCard.bounds.x,
        y: toCard.bounds.y + toH * 0.5,
      };

    const le = linkEvalMap.get(link.id);
    const isLinkSelected = state.selectedLinkId === link.id;
    const isHighlighted =
      isLinkSelected ||
      (focusId !== null &&
        (fromCard.id === focusId ||
          toCard.id === focusId ||
          upstreamSet.has(fromCard.id) ||
          downstreamSet.has(toCard.id)));
    const dimByFocus = focusId !== null && !isHighlighted;
    const dimByTag =
      state.activeTag !== null &&
      !cardHasTag(fromCard, state.activeTag) &&
      !cardHasTag(toCard, state.activeTag);

    // Check if direct path crosses any intervening non-endpoint card
    const blockers = cardAabbs.filter(
      (b) =>
        b.id !== fromCard.id &&
        b.id !== toCard.id &&
        segmentIntersectsRect(start.x, start.y, end.x, end.y, b.x - 10, b.y - 10, b.w + 20, b.h + 20),
    );

    ctx.save();
    let baseAlpha = 0.92;
    if (lod === 1 && !isHighlighted) baseAlpha = isCrossSubsystem ? 0.34 : 0.2;
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.1 : link.muted ? 0.25 : baseAlpha;

    let stroke = theme.linkDefault;
    if (isLinkSelected) stroke = theme.ink;
    else if (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle") {
      stroke = theme.failFg;
    } else if (focusId && (toCard.id === focusId || upstreamSet.has(fromCard.id))) {
      stroke = theme.amberFg;
    } else if (focusId && (fromCard.id === focusId || downstreamSet.has(toCard.id))) {
      stroke = theme.accent;
    }

    ctx.strokeStyle = stroke;
    const screenW = isLinkSelected ? 2.4 : isHighlighted ? 1.9 : 1.3;
    ctx.lineWidth = lod === 0 ? screenW : screenW / camera.zoom;
    if (link.muted) ctx.setLineDash([5, 4]);

    let midpoint: Point2D;
    if (blockers.length > 0) {
      // Route a clean 5-segment rounded-elbow channel through the clear gap above/below blockers
      const minBlockY = Math.min(...blockers.map((b) => b.y));
      const maxBlockY = Math.max(...blockers.map((b) => b.y + b.h));
      const avgY = (start.y + end.y) * 0.5;
      const goAbove = Math.abs(avgY - minBlockY) <= Math.abs(maxBlockY - avgY);
      const laneShift = ((laneCounter++ % 4) - 1.5) * 6;
      const channelY = (goAbove ? minBlockY - 22 : maxBlockY + 22) + laneShift;
      const stubOut = start.x + 26;
      const stubIn = end.x - 26;
      const pts: Point2D[] = [
        start,
        { x: stubOut, y: start.y },
        { x: stubOut, y: channelY },
        { x: stubIn, y: channelY },
        { x: stubIn, y: end.y },
        end,
      ];
      drawRoundedPolyline(ctx, pts, 10);
      ctx.stroke();
      midpoint = { x: (stubOut + stubIn) * 0.5, y: channelY };
    } else {
      const handle = Math.max(48, Math.min(200, Math.abs(end.x - start.x) * 0.44));
      const cp1 = { x: start.x + handle, y: start.y };
      const cp2 = { x: end.x - handle, y: end.y };
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);
      ctx.stroke();
      midpoint = {
        x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
        y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
      };
    }
    ctx.setLineDash([]);

    if (lod === 0 || isHighlighted || (lod === 1 && isCrossSubsystem)) {
      const arrowScale = lod === 0 ? 1 : 1 / camera.zoom;
      ctx.fillStyle = stroke;
      ctx.beginPath();
      ctx.arc(start.x, start.y, 2.8 * arrowScale, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x - 6.5 * arrowScale, end.y - 3.3 * arrowScale);
      ctx.lineTo(end.x - 6.5 * arrowScale, end.y + 3.3 * arrowScale);
      ctx.closePath();
      ctx.fill();
    }

    if (lod === 0 || isLinkSelected) {
      const label = le && le.formatted && le.formatted !== "—" ? compactValueText(le.formatted) : "·";
      ctx.font = FONT_MONO_BOLD;
      const tw = ctx.measureText(label).width;
      const pw = Math.max(24, tw + 12);
      const ph = 18;
      const px = midpoint.x - pw / 2;
      const py = midpoint.y - ph / 2;
      roundRect(ctx, px, py, pw, ph, 9);
      ctx.fillStyle = isLinkSelected
        ? theme.ink
        : le?.status === "unit-mismatch"
          ? theme.failBg
          : theme.linkPillBg;
      ctx.fill();
      ctx.strokeStyle = isLinkSelected ? theme.ink : theme.cardBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = isLinkSelected
        ? theme.cardBg
        : le?.status === "unit-mismatch"
          ? theme.failFg
          : theme.ink;
      ctx.textBaseline = "middle";
      ctx.fillText(label, px + 6, py + ph / 2 + 0.5);

      hitRegions.push({
        kind: "link",
        cardId: fromCard.id,
        linkId: link.id,
        rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 },
      });
    }
    ctx.restore();
  }

  // 1b. Draft wire
  if (state.draftLink) {
    const dl = state.draftLink;
    const targetPt = dl.snappedTarget?.point ?? dl.cursorWorld;
    const handle = Math.max(48, Math.abs(targetPt.x - dl.startWorld.x) * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dl.startWorld.x, dl.startWorld.y);
    ctx.bezierCurveTo(
      dl.startWorld.x + handle,
      dl.startWorld.y,
      targetPt.x - handle,
      targetPt.y,
      targetPt.x,
      targetPt.y,
    );
    ctx.strokeStyle = dl.snappedTarget ? theme.passFg : theme.accent;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Unified 3-Plane Cards (at LOD 2 with subsystem hulls, cards collapse cleanly into the Executive System Blocks)
  if (!(lod === 2 && hulls.length >= 2)) {
    for (const card of Object.values(doc.cards)) {
      const ce = snap.cards[card.id];
      const baseCe = state.baselineSnap?.cards[card.id];
      const isSelected = state.selectedCardIds.has(card.id);
      const isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
      const isUpstream = upstreamSet.has(card.id);
      const isDownstream = downstreamSet.has(card.id);
      const dimByFocus = focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
      const dimByTag = state.activeTag !== null && !cardHasTag(card, state.activeTag);
      const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);
      const dimByBlink = state.blinkActive && !blinkChanged;

      ctx.save();
      let cardAlpha = 1.0;
      if (dimByTag) cardAlpha = 0.14;
      else if (dimByFocus) cardAlpha = 0.24;
      else if (dimByBlink) cardAlpha = 0.5;
      else if (card.muted || ce?.status.state === "muted") cardAlpha = 0.42;
      ctx.globalAlpha = cardAlpha;

      let effectiveActiveCount = card.activeCount ?? card.count;
      for (const cid of snap.activeCases) {
        const kase = doc.cases.find((k) => k.id === cid);
        const ov = kase?.activeCounts[card.id];
        if (ov !== undefined) effectiveActiveCount = ov;
      }

      if (lod === 0) {
        drawCard(ctx, card, ce, baseCe, {
          theme,
          isSelected,
          isHovered,
          isUpstream,
          isDownstream,
          isProposalAffected: state.proposalCardIds.has(card.id),
          effectiveActiveCount,
          plot: state.cardPlots.get(card.id),
          lens: state.lens,
          blinkActive: state.blinkActive,
          blinkChanged,
          globalPlanes: state.globalPlanes,
          imageCache: state.imageCache,
          hitRegions,
        });
      } else {
        drawCardSemanticPlate(
          ctx,
          card,
          ce,
          computeCardHeight(card, ce, state.cardPlots.has(card.id)),
          {
            theme,
            zoom: camera.zoom,
            isSelected,
            isUpstream,
            isDownstream,
            hitRegions,
          },
        );
      }
      ctx.restore();
    }
  }

  // 2b. Bundled Inter-Subsystem Flow Highways at LOD 2 (corridor-routed cleanly around hulls)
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
    const sx = state.probe.worldX * camera.zoom + camera.x;
    const sy = state.probe.worldY * camera.zoom + camera.y;
    drawProbeHud(ctx, state.probe, sx, sy, width, height);
  }
  if (state.showMinimap && Object.keys(doc.cards).length >= 2) {
    drawMinimap(ctx, doc, snap, state.selectedCardIds, camera, width, height, theme);
  }
  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu);
  if (state.scrubLabel) {
    ctx.save();
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 22;
    roundRect(ctx, width / 2 - tw / 2, 54, tw, 24, 12);
    ctx.fillStyle = "#14171f";
    ctx.fill();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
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
  if (!card.model) return { out, in: inn };
  const activeTabId = ce?.activeTab ?? card.model.activeTab;
  const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
  let curY = card.bounds.y + 40;
  if (card.model.tabs.length > 0) curY += 25;
  if (tab) {
    for (let i = 0; i < tab.lines.length; i++) {
      const line = tab.lines[i];
      const m = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
      if (m) out.set(m[1], { x: card.bounds.x + card.bounds.width, y: curY + 9 });
      const rhs = line.split(/[:=<>≤≥]+/).slice(1).join(" ");
      for (const tok of rhs.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
        if (!inn.has(tok[1])) inn.set(tok[1], { x: card.bounds.x, y: curY + 9 });
      }
      if (m && !inn.has(m[1])) inn.set(m[1], { x: card.bounds.x, y: curY + 9 });
      curY += 25;
    }
  }
  return { out, in: inn };
}

function cardChangedFromBaseline(ce: CardEval | undefined, baseCe: CardEval | undefined): boolean {
  if (!ce || !baseCe) return ce !== baseCe;
  if (ce.gates.length !== baseCe.gates.length) return true;
  for (let i = 0; i < ce.gates.length; i++) {
    if (ce.gates[i].pass !== baseCe.gates[i].pass) return true;
  }
  for (const [k, v] of Object.entries(ce.symbols)) {
    if (baseCe.symbols[k]?.formatted !== v.formatted) return true;
  }
  return false;
}

function cardHasTag(card: Card | undefined, tag: string): boolean {
  return Boolean(card && card.tags.includes(tag));
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  baseCe: CardEval | undefined,
  opts: {
    theme: ThemePalette;
    isSelected: boolean;
    isHovered: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    isProposalAffected: boolean;
    effectiveActiveCount: number;
    plot?: CardPlotData;
    lens: ShadingLens;
    blinkActive: boolean;
    blinkChanged: boolean;
    globalPlanes: [boolean, boolean, boolean];
    imageCache: Map<string, HTMLImageElement>;
    hitRegions: HitRegion[];
  },
): void {
  const t = opts.theme;
  const x = card.bounds.x;
  const y = card.bounds.y;
  const w = card.bounds.width;
  const h = computeCardHeight(card, ce, Boolean(opts.plot));
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const domainCode = subsystemCode(card.tags);
  const R = 9;

  // Grounded milled plate contact shadow (zero diffuse SaaS glow)
  ctx.save();
  ctx.shadowColor = t.cardShadow;
  ctx.shadowBlur = opts.isSelected ? 10 : 6;
  ctx.shadowOffsetY = opts.isSelected ? 3 : 2;
  roundRect(ctx, x, y, w, h, R);
  ctx.fillStyle = opts.blinkChanged ? t.cardBgBlink : t.cardBg;
  ctx.fill();
  ctx.restore();

  // Subtle 1px top specular bevel (zero fingernail bars anywhere)
  ctx.save();
  roundRect(ctx, x, y, w, h, R);
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
  ctx.fillRect(x, y, w, 1);
  ctx.restore();

  if (opts.isProposalAffected) {
    ctx.save();
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, R + 3);
    ctx.strokeStyle = t.accent;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  let border = t.cardBorder;
  let lineWidth = 1;
  let borderAlpha = 1;
  if (opts.isSelected) {
    border = t.cardSelectedBorder;
    lineWidth = 1.5;
  } else if (opts.blinkChanged) {
    border = t.amberFg;
    lineWidth = 1.4;
    borderAlpha = 0.72;
  } else if (hasFail) {
    border = t.failFg;
    lineWidth = 1.15;
    borderAlpha = 0.45;
  } else if (opts.isUpstream) {
    border = t.amberFg;
    lineWidth = 1.25;
    borderAlpha = 0.6;
  } else if (opts.isDownstream) {
    border = t.accent;
    lineWidth = 1.25;
    borderAlpha = 0.6;
  }
  ctx.save();
  ctx.globalAlpha *= borderAlpha;
  roundRect(ctx, x, y, w, h, R);
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();

  // Precision curved corner reticle brackets hugging the rounded card perimeter
  if (opts.isSelected) {
    const pad = 4;
    const arm = 7;
    const cr = R + pad;
    const lx = x - pad;
    const rx = x + w + pad;
    const ty = y - pad;
    const by = y + h + pad;
    ctx.save();
    ctx.strokeStyle = t.cardSelectedBorder;
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    // Top-left
    ctx.moveTo(lx, ty + cr + arm);
    ctx.lineTo(lx, ty + cr);
    ctx.quadraticCurveTo(lx, ty, lx + cr, ty);
    ctx.lineTo(lx + cr + arm, ty);
    // Top-right
    ctx.moveTo(rx - cr - arm, ty);
    ctx.lineTo(rx - cr, ty);
    ctx.quadraticCurveTo(rx, ty, rx, ty + cr);
    ctx.lineTo(rx, ty + cr + arm);
    // Bottom-left
    ctx.moveTo(lx, by - cr - arm);
    ctx.lineTo(lx, by - cr);
    ctx.quadraticCurveTo(lx, by, lx + cr, by);
    ctx.lineTo(lx + cr + arm, by);
    // Bottom-right
    ctx.moveTo(rx - cr - arm, by);
    ctx.lineTo(rx - cr, by);
    ctx.quadraticCurveTo(rx, by, rx, by - cr);
    ctx.lineTo(rx, by - cr - arm);
    ctx.stroke();
    ctx.restore();
  }

  if (opts.globalPlanes[0] && card.planes[0]?.visible) {
    const art = ce?.artifacts?.[0];
    const imgKey =
      card.visual?.type === "media"
        ? card.visual.asset
        : art
          ? `art:${art.inputHash}:${art.index}`
          : null;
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

  // Right header avionics annunciators (crisp framed r=3 status + compute plugin + quiet multiplicity)
  let rightCursor = x + w - 10;
  const activeTabObj = card.model
    ? card.model.tabs.find((tb) => tb.id === (ce?.activeTab ?? card.model!.activeTab)) ?? card.model.tabs[0]
    : undefined;
  const isPluginTab = activeTabObj?.fidelity.kind === "plugin";
  if (card.muted || ce?.status.state === "muted") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg, t.divider);
  } else if (ce?.status.state === "pendingPlugin") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PLUG…", t.amberBg, t.amberFg, t.amberFg);
  } else if (hasFail) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg);
  } else if (hasPass) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg);
  }
  if (isPluginTab && ce?.status.state !== "pendingPlugin") {
    rightCursor = drawRightBadge(ctx, rightCursor - 5, y + 17, "PLUG", t.pillBg, t.accent, t.divider);
  }
  if (card.data?.inlineCsv) {
    const rows = Math.max(0, card.data.inlineCsv.trim().split(/\r?\n/).length - 1);
    rightCursor = drawRightBadge(ctx, rightCursor - 5, y + 17, `CSV ${rows}r`, t.pillBg, t.inkSecondary, t.divider);
  }
  const isDegradedCount = opts.effectiveActiveCount < card.count;
  const countLabel = isDegradedCount ? `${opts.effectiveActiveCount}/${card.count}×` : `${card.count}×`;
  let countX: number;
  if (isDegradedCount) {
    countX = drawRightBadge(ctx, rightCursor - 5, y + 17, countLabel, t.amberBg, t.amberFg);
  } else {
    ctx.font = FONT_MONO_BOLD;
    const cw = ctx.measureText(countLabel).width;
    countX = rightCursor - 7 - cw;
    ctx.fillStyle = t.inkSubtle;
    ctx.textBaseline = "middle";
    ctx.fillText(countLabel, countX, y + 17.5);
  }
  opts.hitRegions.push({
    kind: "count",
    cardId: card.id,
    rect: { x: countX - 4, y: y + 8, width: rightCursor - countX + 2, height: 18 },
  });

  // Left header: Engraved monospace domain keycap + 4x4px square status pip + clean title
  let titleLeftX = x + 11;
  if (domainCode) {
    ctx.font = '700 9px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
    const codeW = ctx.measureText(domainCode).width;
    const keyW = codeW + 17;
    const keyH = 16;
    const keyY = y + 9;
    roundRect(ctx, titleLeftX, keyY, keyW, keyH, 4);
    ctx.fillStyle = t.pillBg;
    ctx.fill();
    ctx.strokeStyle = t.divider;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 4x4px machined square status pip (achromatic at rest, live telemetry on gates)
    ctx.fillStyle = hasFail ? t.failFg : hasPass ? t.passFg : t.inkSubtle;
    ctx.fillRect(titleLeftX + 5, keyY + 6, 4, 4);

    ctx.fillStyle = t.inkMuted;
    ctx.textBaseline = "middle";
    ctx.fillText(domainCode, titleLeftX + 12, y + 17.5);
    titleLeftX += keyW + 8;
  } else {
    // Minimal 4x4px square status pip when no domain tag is set
    ctx.fillStyle = hasFail ? t.failFg : hasPass ? t.passFg : t.inkSubtle;
    ctx.fillRect(titleLeftX, y + 15, 4, 4);
    titleLeftX += 10;
  }

  const maxTitleW = Math.max(40, countX - titleLeftX - 8);
  ctx.font = FONT_SANS;
  ctx.fillStyle = t.ink;
  ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, card.name, maxTitleW), titleLeftX, y + 17.5);
  opts.hitRegions.push({
    kind: "title",
    cardId: card.id,
    rect: { x: x + 8, y: y + 4, width: countX - x - 12, height: 26 },
  });

  ctx.beginPath();
  ctx.moveTo(x, y + 34);
  ctx.lineTo(x + w, y + 34);
  ctx.strokeStyle = t.divider;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (opts.globalPlanes[2] && card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((tabItem) => tabItem.id === activeTabId) ?? card.model.tabs[0];

    let curY = y + 34;
    if (card.model.tabs.length > 0) {
      const railH = 24;
      let tx = x + 12;
      for (const tabItem of card.model.tabs) {
        const active = tabItem.id === activeTabId;
        ctx.font = active ? FONT_SMALL_BOLD : FONT_SMALL;
        const tw = ctx.measureText(tabItem.name).width;
        ctx.fillStyle = active ? t.ink : t.inkMuted;
        ctx.textBaseline = "middle";
        ctx.fillText(tabItem.name, tx, curY + railH / 2);
        if (active) {
          ctx.fillStyle = t.ink;
          ctx.fillRect(tx, curY + railH - 1.5, tw, 1.5);
        }
        opts.hitRegions.push({
          kind: "tab",
          cardId: card.id,
          tabId: tabItem.id,
          rect: { x: tx - 4, y: curY + 2, width: tw + 8, height: railH - 2 },
        });
        tx += tw + 14;
      }
      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL_BOLD;
        ctx.fillStyle = t.inkSubtle;
        ctx.textBaseline = "middle";
        ctx.fillText("+", tx, curY + railH / 2);
      }
      opts.hitRegions.push({
        kind: "addTab",
        cardId: card.id,
        rect: { x: tx - 4, y: curY + 2, width: 18, height: railH - 2 },
      });
      ctx.beginPath();
      ctx.moveTo(x, curY + railH);
      ctx.lineTo(x + w, curY + railH);
      ctx.strokeStyle = t.divider;
      ctx.lineWidth = 1;
      ctx.stroke();
      curY += railH + 6;
    } else {
      curY += 6;
    }

    if (tab) {
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const rowH = 25;
      for (let i = 0; i < tab.lines.length; i++) {
        const line = tab.lines[i];
        const gate = gateByLine.get(i);
        const err = ce?.errors[i];
        const symMatch = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
        const symName = symMatch?.[1];
        const symEval: SymbolEval | undefined = symName ? ce?.symbols[symName] : undefined;
        const baseSymEval = symName ? baseCe?.symbols[symName] : undefined;
        const symMeta = symName ? card.model.symbols[symName] : undefined;
        const isSacred = symMeta?.lock === "sacred";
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
          const margin =
            gate.marginPct !== undefined && gate.marginPct !== null
              ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%`
              : "";
          const badgeText = `${gate.pass ? "✓" : "✕"}${margin}`;
          badgeLeftX = drawRightBadge(
            ctx,
            x + w - 10,
            curY + 9,
            badgeText,
            gate.pass ? t.passBg : t.failBg,
            gate.pass ? t.passFg : t.failFg,
          );
          const gaugeW = 30;
          const gaugeH = 4;
          const gx = badgeLeftX - gaugeW - 6;
          const gy = curY + 7;
          roundRect(ctx, gx, gy, gaugeW, gaugeH, 2);
          ctx.fillStyle = t.gaugeTrack;
          ctx.fill();
          const mp = gate.marginPct ?? (gate.pass ? 25 : -25);
          const frac = Math.min(1, Math.max(0.16, Math.abs(mp) / 60));
          roundRect(ctx, gx, gy, gaugeW * frac, gaugeH, 1.5);
          ctx.fillStyle = !gate.pass ? t.failFg : mp < 15 ? t.amberFg : t.passFg;
          ctx.fill();
          badgeLeftX = gx - 4;
          opts.hitRegions.push({
            kind: "gate",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            rect: { x: gx, y: curY, width: x + w - 10 - gx, height: 19 },
          });
        } else if (symEval && symName) {
          const valChanged =
            opts.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted);
          const hasUncertainty = compact.includes("±");
          const badgeLabel =
            opts.lens === "provenance" && isSacred
              ? `LOCK ${compact}`
              : isBoundOverride
                ? `● ${compact}`
                : compact;

          if (valChanged || isBoundOverride || (opts.lens === "provenance" && isSacred)) {
            const badgeBg = valChanged ? t.amberBg : isBoundOverride ? t.overrideBg : t.amberBg;
            const badgeFg = valChanged ? t.amberFg : isBoundOverride ? t.overrideFg : t.amberFg;
            badgeLeftX = drawRightBadge(ctx, x + w - 11, curY + 9, badgeLabel, badgeBg, badgeFg);
          } else if (isLiteral && !isSacred) {
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const pw = tw + 12;
            const px = x + w - 11 - pw;
            roundRect(ctx, px, curY + 1, pw, 17, 4.5);
            ctx.fillStyle = t.pillBg;
            ctx.fill();
            ctx.strokeStyle = opts.isHovered ? t.pillHoverBorder : t.pillBorder;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = t.ink;
            ctx.textBaseline = "middle";
            ctx.fillText(badgeLabel, px + 6, curY + 9.5);
            badgeLeftX = px - 2;
          } else {
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const px = x + w - 12 - tw;
            ctx.textBaseline = "middle";
            if (hasUncertainty) {
              const [mainPart, uncPart] = badgeLabel.split("±");
              ctx.fillStyle = t.ink;
              ctx.fillText(mainPart, px, curY + 9.5);
              const mw = ctx.measureText(mainPart).width;
              ctx.fillStyle = t.inkMuted;
              ctx.fillText(`±${uncPart}`, px + mw, curY + 9.5);
            } else {
              ctx.fillStyle = t.ink;
              ctx.fillText(badgeLabel, px, curY + 9.5);
            }
            badgeLeftX = px - 4;
          }

          if (!isSacred && isLiteral) {
            opts.hitRegions.push({
              kind: "scrub",
              cardId: card.id,
              tabId: tab.id,
              lineIndex: i,
              symbol: symName,
              rect: { x: badgeLeftX, y: curY, width: x + w - 11 - badgeLeftX, height: 19 },
            });
          }
          // Half-recessed hardware port socket on right perimeter
          if (opts.isHovered || opts.isSelected) {
            ctx.beginPath();
            ctx.arc(x + w, curY + 9, 3.5, 0, Math.PI * 2);
            ctx.fillStyle = opts.isSelected ? t.accent : t.cardBg;
            ctx.fill();
            ctx.strokeStyle = t.accent;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          opts.hitRegions.push({
            kind: "outHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x + w - 10, y: curY, width: 20, height: 19 },
          });
        }

        if (opts.isHovered && symName) {
          ctx.beginPath();
          ctx.arc(x, curY + 9, 4, 0, Math.PI * 2);
          ctx.fillStyle = t.cardBg;
          ctx.fill();
          ctx.strokeStyle = t.inkMuted;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          opts.hitRegions.push({
            kind: "inHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x - 10, y: curY, width: 20, height: 19 },
          });
        }

        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        drawEquationText(ctx, line, x + 12, curY + 9.5, maxTextW, {
          theme: t,
          isError: Boolean(err),
          isDerived: !isLiteral && !gate,
          isLiteral,
          isProvenance: opts.lens === "provenance",
        });

        opts.hitRegions.push({
          kind: "line",
          cardId: card.id,
          tabId: tab.id,
          lineIndex: i,
          rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH },
        });
        curY += rowH;
      }

      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL;
        ctx.fillStyle = t.inkSubtle;
        ctx.textBaseline = "middle";
        ctx.fillText("+ add equation", x + 12, curY + 5);
      }
      opts.hitRegions.push({
        kind: "addLine",
        cardId: card.id,
        tabId: tab.id,
        rect: { x: x + 8, y: curY - 2, width: 96, height: 18 },
      });
    }

    const activePlot = opts.plot ?? axisSeriesToPlotData(ce);
    if (activePlot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, activePlot, t);
      opts.hitRegions.push({
        kind: "plot",
        cardId: card.id,
        symbol: activePlot.inputSymbol,
        rect: plotRect,
      });
    }

    const pts = ce?.telemetry.sparkline ?? [];
    if (!activePlot && (pts.length >= 2 || opts.lens === "time")) {
      const sh = opts.lens === "time" ? 22 : 14;
      const sx = x + 12;
      const sy = y + h - sh - 6;
      const sw = w - 24;
      if (pts.length >= 2) {
        ctx.beginPath();
        pts.forEach((v, idx) => {
          const px = sx + (idx / (pts.length - 1)) * sw;
          const py = sy + sh - v * sh;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = t.accent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (opts.lens === "time") {
        ctx.fillStyle = t.inkSubtle;
        ctx.font = FONT_SMALL;
        ctx.fillText("steady-state (select Sequence case for time trace)", sx, sy + 10);
      }
    }
    ctx.restore();
  }

  if (opts.globalPlanes[1] && card.planes[1]?.visible && card.markup.length > 0) {
    ctx.save();
    ctx.globalAlpha *= card.planes[1].opacity;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of card.markup) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      stroke.points.forEach((p, idx) => {
        const px = x + p.u * w;
        const py = y + p.v * h;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.isSelected || opts.isHovered) {
    ctx.strokeStyle = t.inkSubtle;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w - 9, y + h - 3);
    ctx.lineTo(x + w - 3, y + h - 9);
    ctx.moveTo(x + w - 5, y + h - 3);
    ctx.lineTo(x + w - 3, y + h - 5);
    ctx.stroke();
    opts.hitRegions.push({
      kind: "resize",
      cardId: card.id,
      rect: { x: x + w - 14, y: y + h - 14, width: 16, height: 16 },
    });
  }
}

