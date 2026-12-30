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
  FONT_MONO,
  FONT_MONO_BOLD,
  FONT_MONO_ITALIC,
  FONT_MONO_SEMIBOLD,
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
    | "subsystem";
  cardId: string;
  subsystemTag?: string;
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

export function computeCardHeight(card: Card, ce: CardEval | undefined, hasPlot = false): number {
  let h = 42;
  if (card.model) {
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
    if (card.model.tabs.length > 0) h += 25;
    if (tab) h += tab.lines.length * 25 + 16;
    if (ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot) h += 96;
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
  const hulls = computeSubsystemHulls(doc, snap, state.cardPlots);
  const hullByTag = new Map(hulls.map((h) => [h.tag, h]));

  // 0. Architectural Subsystem Hulls (background layer; at LOD 2 they show triage header + ghosted child mini-cards)
  if (hulls.length >= 2) {
    for (const hull of hulls) {
      drawSubsystemHull(ctx, hull, doc, snap, state.cardPlots, {
        theme,
        zoom: camera.zoom,
        lod,
        dimmed: state.activeTag !== null && state.activeTag !== hull.tag,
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
        drawCardSemanticPlate(ctx, card, ce, {
          theme,
          zoom: camera.zoom,
          lod,
          isSelected,
          isUpstream,
          isDownstream,
          effectiveActiveCount,
          hasPlot: state.cardPlots.has(card.id),
          hitRegions,
        });
      }
      ctx.restore();
    }
  }

  // 2b. Bundled Inter-Subsystem Flow Highways at LOD 2 (corridor-routed cleanly around hulls)
  if (lod === 2 && hulls.length >= 2) {
    drawSubsystemFlowBundles(ctx, doc, hulls, hullByTag, linkEvalMap, theme, camera.zoom);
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

function compactValueText(raw: string): string {
  const m = raw.match(/^(-?[\d.]+)\s*([^\s[]*)\s*\[(-?[\d.]+)[^\]]*\.\.(-?[\d.]+)[^\]]*\]$/);
  if (m) {
    const [, nom, unit, lo, hi] = m;
    const half = (Number(hi) - Number(lo)) / 2;
    if (Number.isFinite(half) && half > 0) {
      return `${nom} ${unit} ±${Number(half.toPrecision(2))}`.trim();
    }
  }
  return raw;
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

  if (opts.globalPlanes[0] && card.planes[0]?.visible && card.visual?.type === "media") {
    const img = opts.imageCache.get(card.visual.asset);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha *= card.planes[0].opacity;
      roundRect(ctx, x + 2, y + 34, w - 4, h - 36, R - 1);
      ctx.clip();
      ctx.drawImage(img, x + 2, y + 34, w - 4, h - 36);
      ctx.restore();
    }
  }

  // Right header avionics annunciators (crisp framed r=3 status + quiet multiplicity)
  let rightCursor = x + w - 10;
  if (card.muted || ce?.status.state === "muted") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg, t.divider);
  } else if (hasFail) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg);
  } else if (hasPass) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg);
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

    if (opts.plot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, opts.plot, t);
      opts.hitRegions.push({
        kind: "plot",
        cardId: card.id,
        symbol: opts.plot.inputSymbol,
        rect: plotRect,
      });
    }

    const pts = ce?.telemetry.sparkline ?? [];
    if (!opts.plot && (pts.length >= 2 || opts.lens === "time")) {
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

const GREEK_MAP: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  eps: "ε",
  eta: "η",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  phi: "φ",
  omega: "ω",
  Omega: "Ω",
};

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
};

interface MathRun {
  text: string;
  sub?: boolean;
}

function tokenizeMathRuns(input: string): MathRun[] {
  const pretty = input
    .replaceAll("<=", "≤")
    .replaceAll(">=", "≥")
    .replaceAll("!=", "≠")
    .replace(/\^(-?[0-9]+)/g, (_m, exp: string) =>
      exp
        .split("")
        .map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch)
        .join(""),
    );

  const runs: MathRun[] = [];
  const re = /([A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+)|([A-Za-z]+)|([^A-Za-z]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(pretty)) !== null) {
    if (match[1]) {
      const idx = match[1].indexOf("_");
      const rawBase = match[1].slice(0, idx);
      const rawSub = match[1].slice(idx + 1).replaceAll("_", ",");
      runs.push({ text: GREEK_MAP[rawBase] ?? rawBase });
      runs.push({ text: rawSub, sub: true });
    } else if (match[2]) {
      runs.push({ text: GREEK_MAP[match[2]] ?? match[2] });
    } else if (match[3]) {
      runs.push({ text: match[3] });
    }
  }
  return runs;
}

function subFontFrom(baseFont: string): string {
  return baseFont.replace(/(\d+(?:\.\d+)?)px/, (_m, px: string) => `${(Number(px) * 0.74).toFixed(1)}px`);
}

function drawFormattedMath(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  centerY: number,
  maxW: number,
  baseFont: string,
): number {
  const subFont = subFontFrom(baseFont);
  const runs = tokenizeMathRuns(text);
  let curX = x;
  const limitX = x + maxW;

  for (const run of runs) {
    ctx.font = run.sub ? subFont : baseFont;
    const yOff = run.sub ? 3.2 : 0;
    const w = ctx.measureText(run.text).width;
    if (curX + w <= limitX) {
      ctx.fillText(run.text, curX, centerY + yOff);
      curX += w;
    } else {
      const avail = limitX - curX;
      if (avail > 8) {
        const clamped = truncateToWidth(ctx, run.text, avail);
        ctx.fillText(clamped, curX, centerY + yOff);
        curX += ctx.measureText(clamped).width;
      }
      break;
    }
  }
  return curX - x;
}

function drawEquationText(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  centerY: number,
  maxW: number,
  opts: {
    theme: ThemePalette;
    isError: boolean;
    isDerived: boolean;
    isLiteral: boolean;
    isProvenance: boolean;
  },
): void {
  const t = opts.theme;
  ctx.textBaseline = "middle";
  if (opts.isError) {
    ctx.font = FONT_MONO;
    ctx.fillStyle = t.failFg;
    ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY);
    return;
  }
  const m = line.match(/^(\s*[A-Za-z_][A-Za-z_0-9]*)(\s*(?::=|=)\s*)(.*)$/);
  if (!m) {
    ctx.fillStyle = t.inkSecondary;
    drawFormattedMath(ctx, line, x, centerY, maxW, FONT_MONO);
    return;
  }
  const [, sym, eq, rhs] = m;
  const symFont = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO_SEMIBOLD;
  ctx.fillStyle = opts.isProvenance && opts.isDerived ? t.overrideFg : t.ink;
  const symW = drawFormattedMath(ctx, sym.trim(), x, centerY, maxW, symFont);
  const remW = maxW - symW;
  if (remW < 18) return;

  const rhsFont = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO;
  ctx.fillStyle = opts.isLiteral ? t.inkMuted : t.inkSecondary;
  drawFormattedMath(ctx, `${eq}${rhs}`, x + symW, centerY, remW, rhsFont);
}

function cardHasTag(card: Card | undefined, tag: string): boolean {
  return Boolean(card && card.tags.includes(tag));
}

interface SubsystemHull {
  tag: string;
  label: string;
  cardIds: string[];
  rect: Rect;
  passing: number;
  failing: number;
}

function computeSubsystemHulls(
  doc: Document,
  snap: EvaluatedSnapshot,
  cardPlots: Map<string, CardPlotData>,
): SubsystemHull[] {
  const byTag = new Map<string, Card[]>();
  for (const card of Object.values(doc.cards)) {
    const tag = card.tags[0];
    if (!tag) continue;
    const list = byTag.get(tag) ?? [];
    list.push(card);
    byTag.set(tag, list);
  }
  const hulls: SubsystemHull[] = [];
  for (const [tag, cards] of byTag.entries()) {
    if (cards.length < 2) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let passing = 0;
    let failing = 0;
    for (const c of cards) {
      const ch = computeCardHeight(c, snap.cards[c.id], cardPlots.has(c.id));
      minX = Math.min(minX, c.bounds.x);
      minY = Math.min(minY, c.bounds.y);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      maxY = Math.max(maxY, c.bounds.y + ch);
      const ce = snap.cards[c.id];
      if (ce) {
        for (const g of ce.gates) {
          if (g.pass) passing++;
          else failing++;
        }
      }
    }
    const padX = 28;
    const padTop = 26;
    const padBottom = 26;
    hulls.push({
      tag,
      label: tag.toUpperCase(),
      cardIds: cards.map((c) => c.id),
      rect: {
        x: minX - padX,
        y: minY - padTop,
        width: maxX - minX + padX * 2,
        height: maxY - minY + padTop + padBottom,
      },
      passing,
      failing,
    });
  }
  return hulls;
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - rx],
    [dx, rx + rw - x1],
    [-dy, y1 - ry],
    [dy, ry + rh - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function drawRoundedPolyline(ctx: CanvasRenderingContext2D, pts: Point2D[], radius: number): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(radius, d1 * 0.45, d2 * 0.45);
    ctx.arcTo(curr.x, curr.y, next.x, next.y, r);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

function parseMetricValue(formatted: string): { kind: "power" | "mass"; si: number } | null {
  const clean = formatted.split("±")[0].trim();
  const m = clean.match(/^(-?[\d.]+)\s*(GW|MW|kW|W|mW|Mg|t|kg|g)$/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  switch (m[2]) {
    case "GW": return { kind: "power", si: v * 1e9 };
    case "MW": return { kind: "power", si: v * 1e6 };
    case "kW": return { kind: "power", si: v * 1e3 };
    case "W": return { kind: "power", si: v };
    case "mW": return { kind: "power", si: v * 1e-3 };
    case "Mg":
    case "t": return { kind: "mass", si: v * 1e3 };
    case "kg": return { kind: "mass", si: v };
    case "g": return { kind: "mass", si: v * 1e-3 };
    default: return null;
  }
}

function formatCompactSi(kind: "power" | "mass", si: number): string {
  const abs = Math.abs(si);
  if (kind === "power") {
    if (abs >= 1e6) return `${(si / 1e6).toFixed(2).replace(/\.?0+$/, "")} MW`;
    if (abs >= 1e3) return `${(si / 1e3).toFixed(abs >= 1e4 ? 1 : 2).replace(/\.?0+$/, "")} kW`;
    return `${si.toFixed(0)} W`;
  }
  if (abs >= 1e3) return `${(si / 1e3).toFixed(2).replace(/\.?0+$/, "")} Mg`;
  if (abs >= 1) return `${si.toFixed(abs >= 10 ? 0 : 1).replace(/\.?0+$/, "")} kg`;
  return `${(si * 1e3).toFixed(0)} g`;
}

function computeHullBudgetSummary(
  hull: SubsystemHull,
  doc: Document,
  snap: EvaluatedSnapshot,
): string {
  let maxPowerW = 0;
  let totalMassKg = 0;
  for (const cid of hull.cardIds) {
    const ce = snap.cards[cid];
    if (!ce) continue;
    const card = doc.cards[cid];
    for (const [sym, ev] of Object.entries(ce.symbols)) {
      const parsed = parseMetricValue(ev.formatted);
      if (!parsed) continue;
      if (parsed.kind === "mass" && (sym === "mass" || card?.model?.symbols[sym]?.rollup === "sum")) {
        totalMassKg += parsed.si;
      } else if (parsed.kind === "power") {
        maxPowerW = Math.max(maxPowerW, parsed.si);
      }
    }
  }
  const parts: string[] = [];
  if (maxPowerW > 0) parts.push(formatCompactSi("power", maxPowerW));
  if (totalMassKg > 0) parts.push(formatCompactSi("mass", totalMassKg));
  return parts.join(" · ");
}

function shortModuleName(name: string): string {
  const words = name.replace(/\([^)]*\)/g, "").trim().split(/\s+/);
  const meaningful = words.filter((w) => !/^(VDC|VAC|Main|Deployable|Pressurized|Zero-Boiloff|Fault-Tolerant)$/i.test(w));
  const pick = meaningful.length > 0 ? meaningful : words;
  return pick.slice(0, 2).join(" ");
}

function drawSubsystemHull(
  ctx: CanvasRenderingContext2D,
  hull: SubsystemHull,
  doc: Document,
  snap: EvaluatedSnapshot,
  cardPlots: Map<string, CardPlotData>,
  opts: {
    theme: ThemePalette;
    zoom: number;
    lod: 0 | 1 | 2;
    dimmed: boolean;
    hitRegions: HitRegion[];
  },
): void {
  const { theme: t, zoom, lod } = opts;
  const r = hull.rect;
  const hasFail = hull.failing > 0;
  const radius = Math.min(34, 12 / zoom);

  ctx.save();
  if (opts.dimmed) ctx.globalAlpha = 0.2;

  // Translucent architectural container (zero bottom fingernail bars!)
  roundRect(ctx, r.x, r.y, r.width, r.height, radius);
  ctx.fillStyle = t.cardBg;
  ctx.globalAlpha *= lod === 2 ? 0.34 : lod === 1 ? 0.2 : 0.11;
  ctx.fill();

  // Calm neutral border at every zoom level
  ctx.globalAlpha = opts.dimmed ? 0.2 : 1;
  ctx.strokeStyle = lod === 2 ? t.cardBorder : t.divider;
  ctx.lineWidth = (lod === 2 ? 1.2 : 1.0) / zoom;
  if (lod === 0) ctx.setLineDash([6 / zoom, 5 / zoom]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Unified header cleanly ABOVE top edge across all 3 LODs (with live rolled-up budget at LOD 2!)
  const fontPx = (lod === 2 ? 13 : 11.5) / zoom;
  const headerY = r.y - 16 / zoom;
  const headerX = r.x + 6 / zoom;

  ctx.font = `700 ${fontPx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = lod === 2 ? t.ink : t.inkMuted;
  ctx.textBaseline = "middle";
  const labelStr = `${hull.label}  ·  ${hull.cardIds.length}`;
  ctx.fillText(labelStr, headerX, headerY);

  let rightLimitX = r.x + r.width - 4 / zoom;
  if (lod >= 1 && hull.passing + hull.failing > 0) {
    const badgeText = hasFail
      ? `✕ ${hull.failing} FAIL`
      : `✓ ${hull.passing} PASS`;
    const bFontPx = 10 / zoom;
    ctx.font = `600 ${bFontPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const bw = ctx.measureText(badgeText).width + 12 / zoom;
    const bh = 18 / zoom;
    const bx = rightLimitX - bw;
    const by = headerY - bh / 2;
    roundRect(ctx, bx, by, bw, bh, 4.5 / zoom);
    ctx.fillStyle = hasFail ? t.failBg : t.passBg;
    ctx.fill();
    ctx.fillStyle = hasFail ? t.failFg : t.passFg;
    ctx.fillText(badgeText, bx + 6 / zoom, headerY + 0.5 / zoom);
    rightLimitX = bx - 8 / zoom;
  }

  // Live rolled-up subsystem budget (e.g. "35.7 kW · 7.8 Mg") right in the LOD 2 header
  if (lod === 2) {
    const budget = computeHullBudgetSummary(hull, doc, snap);
    if (budget) {
      ctx.font = `700 ${fontPx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      const labelW = ctx.measureText(labelStr).width;
      const budgetX = headerX + labelW + 10 / zoom;
      const availW = rightLimitX - budgetX;
      if (availW > 36 / zoom) {
        const bPx = 10 / zoom;
        ctx.font = `500 ${bPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.fillStyle = t.inkMuted;
        ctx.fillText(truncateToWidth(ctx, budget, availW), budgetX, headerY + 0.5 / zoom);
      }
    }
  }

  // At LOD 2: render informative 2-line spatial mini-cards (short name + live value + failing margin)
  // so every module's real numerical state is readable even at 25% zoom!
  if (lod === 2) {
    for (const cid of hull.cardIds) {
      const card = doc.cards[cid];
      if (!card) continue;
      const ce = snap.cards[cid];
      const ch = computeCardHeight(card, ce, cardPlots.has(cid));
      const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [];
      const cFail = failingGates.length > 0;
      const cPass = ce && ce.gates.length > 0 && !cFail;

      ctx.save();
      roundRect(ctx, card.bounds.x, card.bounds.y, card.bounds.width, ch, 12);
      ctx.fillStyle = cFail ? t.failRowWash : t.cardBg;
      ctx.fill();
      ctx.strokeStyle = cFail ? t.failFg : t.cardBorder;
      ctx.globalAlpha = cFail ? 0.55 : 0.78;
      ctx.lineWidth = (cFail ? 1.3 : 1.0) / zoom;
      ctx.stroke();
      ctx.globalAlpha = 1;

      const padX = 14;
      const topY = card.bounds.y + ch * 0.32;
      const botY = card.bounds.y + ch * 0.7;

      // Top line: subtle status dot + clean short module name
      const dotR = 3.0 / zoom;
      ctx.fillStyle = cFail ? t.failFg : cPass ? t.passFg : t.inkSubtle;
      ctx.beginPath();
      ctx.arc(card.bounds.x + padX + dotR, topY, dotR, 0, Math.PI * 2);
      ctx.fill();

      const namePx = Math.min(26, 8.8 / zoom);
      ctx.font = `600 ${namePx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillStyle = t.inkMuted;
      ctx.textBaseline = "middle";
      const nameStart = card.bounds.x + padX + dotR * 2.8;
      ctx.fillText(
        truncateToWidth(ctx, shortModuleName(card.name), card.bounds.x + card.bounds.width - nameStart - padX),
        nameStart,
        topY,
      );

      // Bottom line: live primary numeric readout + failing margin in coral
      const firstSym = ce ? Object.values(ce.symbols)[0] : undefined;
      const valStr = firstSym ? compactValueText(firstSym.formatted).split("±")[0].trim() : "";
      const worst = failingGates[0];
      const marginStr =
        cFail && worst && worst.marginPct !== undefined && worst.marginPct !== null
          ? `${worst.marginPct.toFixed(0)}%`
          : "";

      const valPx = Math.min(30, 10 / zoom);
      ctx.font = `600 ${valPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      if (marginStr) {
        const mw = ctx.measureText(marginStr).width;
        ctx.fillStyle = t.failFg;
        ctx.fillText(marginStr, card.bounds.x + card.bounds.width - padX - mw, botY);
        if (valStr) {
          ctx.fillStyle = t.ink;
          ctx.fillText(
            truncateToWidth(ctx, valStr, card.bounds.width - padX * 2 - mw - 12),
            card.bounds.x + padX,
            botY,
          );
        }
      } else if (valStr) {
        ctx.fillStyle = t.ink;
        ctx.fillText(
          truncateToWidth(ctx, valStr, card.bounds.width - padX * 2),
          card.bounds.x + padX,
          botY,
        );
      }
      ctx.restore();
    }
  }

  opts.hitRegions.push({
    kind: "subsystem",
    cardId: hull.cardIds[0],
    subsystemTag: hull.tag,
    rect: lod === 2 ? r : { x: r.x, y: r.y - 28 / zoom, width: r.width, height: 32 / zoom },
  });

  ctx.restore();
}

function drawSubsystemFlowBundles(
  ctx: CanvasRenderingContext2D,
  doc: Document,
  hulls: SubsystemHull[],
  hullByTag: Map<string, SubsystemHull>,
  linkEvalMap: Map<string, LinkEval>,
  theme: ThemePalette,
  zoom: number,
): void {
  interface Bundle {
    fromTag: string;
    toTag: string;
    count: number;
    hasError: boolean;
    sampleLabel: string | null;
    sumPowerW: number;
    powerCount: number;
    sumMassKg: number;
    massCount: number;
    fromSide: "left" | "right" | "top" | "bottom";
    toSide: "left" | "right" | "top" | "bottom";
    crossesOther: boolean;
  }

  const bundlesMap = new Map<string, Bundle>();
  for (const link of Object.values(doc.links)) {
    const fc = doc.cards[link.from.cardId];
    const tc = doc.cards[link.to.cardId];
    const ft = fc?.tags[0];
    const tt = tc?.tags[0];
    if (!ft || !tt || ft === tt) continue;
    if (!hullByTag.has(ft) || !hullByTag.has(tt)) continue;
    const key = `${ft}->${tt}`;
    let entry = bundlesMap.get(key);
    if (!entry) {
      const fh = hullByTag.get(ft)!;
      const th = hullByTag.get(tt)!;
      const fcPt = { x: fh.rect.x + fh.rect.width / 2, y: fh.rect.y + fh.rect.height / 2 };
      const tcPt = { x: th.rect.x + th.rect.width / 2, y: th.rect.y + th.rect.height / 2 };
      const dx = tcPt.x - fcPt.x;
      const dy = tcPt.y - fcPt.y;
      const crossesOther = hulls.some(
        (h) =>
          h.tag !== ft &&
          h.tag !== tt &&
          segmentIntersectsRect(
            fcPt.x,
            fcPt.y,
            tcPt.x,
            tcPt.y,
            h.rect.x - 16,
            h.rect.y - 16,
            h.rect.width + 32,
            h.rect.height + 32,
          ),
      );
      const fromSide: Bundle["fromSide"] = crossesOther
        ? "top"
        : Math.abs(dx) >= Math.abs(dy)
          ? dx >= 0
            ? "right"
            : "left"
          : dy >= 0
            ? "bottom"
            : "top";
      const toSide: Bundle["toSide"] = crossesOther
        ? "top"
        : Math.abs(dx) >= Math.abs(dy)
          ? dx >= 0
            ? "left"
            : "right"
          : dy >= 0
            ? "top"
            : "bottom";
      entry = {
        fromTag: ft,
        toTag: tt,
        count: 0,
        hasError: false,
        sampleLabel: null,
        sumPowerW: 0,
        powerCount: 0,
        sumMassKg: 0,
        massCount: 0,
        fromSide,
        toSide,
        crossesOther,
      };
      bundlesMap.set(key, entry);
    }
    entry.count++;
    const le = linkEvalMap.get(link.id);
    if (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle") {
      entry.hasError = true;
    }
    if (le?.formatted && le.formatted !== "—") {
      const parsed = parseMetricValue(le.formatted);
      if (parsed?.kind === "power") {
        entry.sumPowerW += parsed.si;
        entry.powerCount++;
      } else if (parsed?.kind === "mass") {
        entry.sumMassKg += parsed.si;
        entry.massCount++;
      }
      if (!entry.sampleLabel) {
        entry.sampleLabel = compactValueText(le.formatted).split("±")[0].trim();
      }
    }
  }

  const bundles = Array.from(bundlesMap.values());
  // Distribute edge ports evenly per (hull, side) sorted by target center so bundles NEVER collapse onto one point
  const portOrder = new Map<string, Bundle[]>();
  const registerPort = (tag: string, side: string, b: Bundle) => {
    const k = `${tag}:${side}`;
    const arr = portOrder.get(k) ?? [];
    arr.push(b);
    portOrder.set(k, arr);
  };
  for (const b of bundles) {
    registerPort(b.fromTag, b.fromSide, b);
    registerPort(b.toTag, b.toSide, b);
  }
  for (const [k, arr] of portOrder.entries()) {
    const [tag, side] = k.split(":");
    const isVert = side === "left" || side === "right";
    arr.sort((a, b) => {
      const otherA = hullByTag.get(a.fromTag === tag ? a.toTag : a.fromTag)!;
      const otherB = hullByTag.get(b.fromTag === tag ? b.toTag : b.fromTag)!;
      const valA = isVert
        ? otherA.rect.y + otherA.rect.height / 2
        : otherA.rect.x + otherA.rect.width / 2;
      const valB = isVert
        ? otherB.rect.y + otherB.rect.height / 2
        : otherB.rect.x + otherB.rect.width / 2;
      return valA - valB;
    });
  }

  const portPoint = (tag: string, side: Bundle["fromSide"], b: Bundle): Point2D => {
    const r = hullByTag.get(tag)!.rect;
    const list = portOrder.get(`${tag}:${side}`) ?? [b];
    const idx = Math.max(0, list.indexOf(b));
    const frac = list.length === 1 ? 0.5 : 0.22 + (idx / (list.length - 1)) * 0.56;
    if (side === "right") return { x: r.x + r.width, y: r.y + r.height * frac };
    if (side === "left") return { x: r.x, y: r.y + r.height * frac };
    if (side === "top") return { x: r.x + r.width * frac, y: r.y };
    return { x: r.x + r.width * frac, y: r.y + r.height };
  };

  const globalMinY = Math.min(...hulls.map((h) => h.rect.y));
  const placedPills: Array<{ x: number; y: number; text: string; stroke: string }> = [];
  let topCorridorLane = 0;
  let gutterLane = 0;

  for (const b of bundles) {
    const start = portPoint(b.fromTag, b.fromSide, b);
    const end = portPoint(b.toTag, b.toSide, b);
    const stroke = b.hasError ? theme.failFg : theme.linkDefault;

    let pts: Point2D[];
    let labelPt: Point2D;
    if (b.crossesOther) {
      // Exact horizontal corridor track above all hulls (zero Bezier sag!)
      const corridorY = globalMinY - 46 / zoom - topCorridorLane++ * (28 / zoom);
      pts = [start, { x: start.x, y: corridorY }, { x: end.x, y: corridorY }, end];
      labelPt = { x: (start.x + end.x) * 0.5, y: corridorY };
    } else if (b.fromSide === "right" || b.fromSide === "left") {
      // Clean 3-segment rounded-elbow in the wide 280px gutter with staggered busX lanes
      const stagger = ((gutterLane++ % 3) - 1) * 36;
      const busX = (start.x + end.x) * 0.5 + stagger;
      pts = [start, { x: busX, y: start.y }, { x: busX, y: end.y }, end];
      labelPt = { x: busX, y: (start.y + end.y) * 0.5 };
    } else {
      const busY = (start.y + end.y) * 0.5;
      pts = [start, { x: start.x, y: busY }, { x: end.x, y: busY }, end];
      labelPt = { x: (start.x + end.x) * 0.5, y: busY };
    }

    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.min(2.4, 1.35 + b.count * 0.22) / zoom;
    ctx.globalAlpha = 0.78;
    drawRoundedPolyline(ctx, pts, 14 / zoom);
    ctx.stroke();

    // Directional arrowhead aligned with final segment
    const prev = pts[pts.length - 2];
    const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
    const al = 7 / zoom;
    ctx.fillStyle = stroke;
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - al * Math.cos(ang - 0.42), end.y - al * Math.sin(ang - 0.42));
    ctx.lineTo(end.x - al * Math.cos(ang + 0.42), end.y - al * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Show real summed physical flow totals (e.g. "2.68 kW", "21.8 kW") instead of generic "2 flows"!
    let text: string;
    if (b.powerCount === b.count && b.powerCount > 0) {
      text = formatCompactSi("power", b.sumPowerW);
    } else if (b.massCount === b.count && b.massCount > 0) {
      text = formatCompactSi("mass", b.sumMassKg);
    } else if (b.count === 1 && b.sampleLabel) {
      text = b.sampleLabel;
    } else if (b.powerCount > 0) {
      text = `${formatCompactSi("power", b.sumPowerW)} · ${b.count}`;
    } else {
      text = `${b.count} flows`;
    }
    placedPills.push({ x: labelPt.x, y: labelPt.y, text, stroke });
  }

  // 1-pass Y-separation on pills that share a vertical gutter so pills NEVER overlap
  const minSepY = 24 / zoom;
  placedPills.sort((a, b) => a.y - b.y);
  for (let i = 1; i < placedPills.length; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(placedPills[i].x - placedPills[j].x) < 70 / zoom) {
        if (Math.abs(placedPills[i].y - placedPills[j].y) < minSepY) {
          placedPills[i].y = placedPills[j].y + minSepY;
        }
      }
    }
  }

  for (const pill of placedPills) {
    ctx.save();
    const fontPx = 9.5 / zoom;
    ctx.font = `600 ${fontPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const tw = ctx.measureText(pill.text).width;
    const pw = tw + 12 / zoom;
    const ph = 17 / zoom;
    const px = pill.x - pw / 2;
    const py = pill.y - ph / 2;
    roundRect(ctx, px, py, pw, ph, 8.5 / zoom);
    ctx.fillStyle = theme.linkPillBg;
    ctx.fill();
    ctx.fillStyle = theme.inkSecondary;
    ctx.textBaseline = "middle";
    ctx.fillText(pill.text, px + 6 / zoom, pill.y + 0.5 / zoom);
    ctx.restore();
  }
}

function drawWrappedTitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
  lineH: number,
): void {
  if (ctx.measureText(text).width <= maxW) {
    ctx.fillText(text, x, y);
    return;
  }
  const words = text.split(" ");
  let line1 = "";
  let idx = 0;
  while (idx < words.length) {
    const next = line1 ? `${line1} ${words[idx]}` : words[idx];
    if (ctx.measureText(next).width <= maxW) {
      line1 = next;
      idx++;
    } else {
      break;
    }
  }
  if (!line1) {
    ctx.fillText(truncateToWidth(ctx, text, maxW), x, y);
    return;
  }
  ctx.fillText(line1, x, y);
  const rest = words.slice(idx).join(" ");
  if (rest) {
    ctx.fillText(truncateToWidth(ctx, rest, maxW), x, y + lineH);
  }
}

function drawCardSemanticPlate(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  opts: {
    theme: ThemePalette;
    zoom: number;
    lod: 1 | 2;
    isSelected: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    effectiveActiveCount: number;
    hasPlot: boolean;
    hitRegions: HitRegion[];
  },
): void {
  const { theme: t, zoom } = opts;
  const x = card.bounds.x;
  const y = card.bounds.y;
  const w = card.bounds.width;
  const h = computeCardHeight(card, ce, opts.hasPlot);
  const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [];
  const hasFail = failingGates.length > 0;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const R = 9;

  // Unified calm card shell matching LOD 0 (ZERO bottom fingernail bars!)
  ctx.save();
  roundRect(ctx, x, y, w, h, R);
  ctx.fillStyle = t.cardBg;
  ctx.fill();

  let border = t.cardBorder;
  let lw = 1.0 / zoom;
  let borderAlpha = 1;
  if (opts.isSelected) {
    border = t.cardSelectedBorder;
    lw = 1.8 / zoom;
  } else if (hasFail) {
    border = t.failFg;
    lw = 1.2 / zoom;
    borderAlpha = 0.45;
  } else if (opts.isUpstream) {
    border = t.amberFg;
    lw = 1.3 / zoom;
    borderAlpha = 0.65;
  } else if (opts.isDownstream) {
    border = t.accent;
    lw = 1.3 / zoom;
    borderAlpha = 0.65;
  }
  ctx.save();
  ctx.globalAlpha *= borderAlpha;
  roundRect(ctx, x, y, w, h, R);
  ctx.strokeStyle = border;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  const padX = 14;
  const padY = 14;

  // Top-right quiet status / worst-margin pill (silence = pass; coral = fail)
  let titleMaxW = w - padX * 2;
  if (hasFail || hasPass) {
    const worst = failingGates[0];
    const gText = hasFail
      ? worst && worst.marginPct !== undefined && worst.marginPct !== null
        ? `✕ ${worst.marginPct.toFixed(0)}%`
        : `✕ ${failingGates.length}`
      : `✓`;
    const badgePx = Math.min(18, 9.5 / zoom);
    ctx.font = `700 ${badgePx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const gw = ctx.measureText(gText).width + 10 / zoom;
    const gh = 18 / zoom;
    const bx = x + w - padX - gw;
    const by = y + padY;
    roundRect(ctx, bx, by, gw, gh, 4.5 / zoom);
    ctx.fillStyle = hasFail ? t.failBg : t.passBg;
    ctx.fill();
    ctx.fillStyle = hasFail ? t.failFg : t.passFg;
    ctx.textBaseline = "middle";
    ctx.fillText(gText, bx + 5 / zoom, by + gh / 2 + 0.5 / zoom);
    titleMaxW = Math.max(80, bx - (x + padX) - 8);
  }

  // 2-line wrapped screen-space readable title
  const titlePx = Math.min(20, 11.5 / zoom);
  ctx.font = `600 ${titlePx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = t.inkSecondary;
  ctx.textBaseline = "top";
  drawWrappedTitle(ctx, card.name, x + padX, y + padY, titleMaxW, titlePx * 1.24);

  // Hero instrument readout (labeled symbol + large high-contrast tabular mono value — zero dead chasm!)
  const firstSym = ce ? Object.entries(ce.symbols)[0] : undefined;
  if (firstSym) {
    const [symKey, symVal] = firstSym;
    const nominalOnly = compactValueText(symVal.formatted).split("±")[0].trim();
    const symPx = Math.min(16, 9.5 / zoom);
    const valPx = Math.min(28, 15.5 / zoom);
    const baseY = y + h - 16;

    ctx.textBaseline = "bottom";
    ctx.fillStyle = t.inkMuted;
    drawFormattedMath(
      ctx,
      symKey,
      x + padX,
      baseY - valPx * 1.15,
      w - padX * 2,
      `500 ${symPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`,
    );

    ctx.font = `600 ${valPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = t.ink;
    ctx.fillText(truncateToWidth(ctx, nominalOnly, w - padX * 2), x + padX, baseY);
  }

  opts.hitRegions.push({
    kind: "title",
    cardId: card.id,
    rect: { x, y, width: w, height: h },
  });
  ctx.restore();
}
