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

export type ShadingLens = "schematic" | "margin" | "provenance" | "time";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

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
    | "link";
  cardId: string;
  tabId?: string;
  linkId?: string;
  lineIndex?: number;
  symbol?: string;
  rect: Rect; // world space
}

export interface PieMenuState {
  screenX: number;
  screenY: number;
  hovered: ShadingLens | null;
}

export interface DraftLinkState {
  fromCardId: string;
  fromSymbol: string;
  startWorld: Point2D;
  cursorWorld: Point2D;
  snappedTarget?: { cardId: string; symbol: string; point: Point2D } | null;
}

export interface ProbeHudState {
  worldX: number;
  worldY: number;
  title: string;
  lines: string[];
  sensitivities?: { label: string; elasticity: number }[];
  ensemble?: { min: number; nominal: number; max: number; draws: number[] };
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
  baselineSnap: EvaluatedSnapshot | null; // present during Space Blink-Compare
  camera: Camera;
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
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  imageCache: Map<string, HTMLImageElement>;
}

const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SMALL = '500 10px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_MONO = '400 11.5px "JetBrains Mono", ui-monospace, monospace';
const FONT_MONO_ITALIC = 'italic 400 11.5px "JetBrains Mono", ui-monospace, monospace';
const FONT_MONO_BOLD = '600 10.5px "JetBrains Mono", ui-monospace, monospace';

export const LITERAL_SCRUB_RE =
  /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(:=|=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)(?:\s*(±|\+-)\s*([\d.]+%?))?\s*([A-Za-z°/%^*0-9\s]*)$/;

interface PortAnchors {
  out: Map<string, Point2D>;
  in: Map<string, Point2D>;
}

/**
 * Compute required height for a Card so lines & sparklines never silently clip.
 */
export function computeCardHeight(card: Card, ce: CardEval | undefined): number {
  let h = 40;
  if (card.model) {
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
    if (card.model.tabs.length > 0) h += 24;
    if (tab) h += tab.lines.length * 24 + 20;
    if (ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  return Math.max(card.bounds.height, h);
}

/**
 * Immediate-mode Canvas2D renderer: pixel-budgeted text, true symbol-port routing,
 * real Z lenses, delta Blink-Compare, and zero DOM-per-card overhead.
 */
export function renderCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState,
): HitRegion[] {
  const { doc, snap, camera } = state;
  const hitRegions: HitRegion[] = [];

  ctx.save();
  ctx.fillStyle = "#f6f5f0";
  ctx.fillRect(0, 0, width, height);
  drawDotGrid(ctx, width, height, camera);

  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  // Figma-style magnetic alignment guides during move/grab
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

  // Axis lock guide lines during Blender G-grab
  if (state.grabAxis && state.grabAxis.axis !== "none") {
    ctx.save();
    ctx.lineWidth = 1.2 / camera.zoom;
    ctx.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
    if (state.grabAxis.axis === "x") {
      ctx.strokeStyle = "#dc2626";
      ctx.beginPath();
      ctx.moveTo(state.grabAxis.originWorld.x - 5000, state.grabAxis.originWorld.y);
      ctx.lineTo(state.grabAxis.originWorld.x + 5000, state.grabAxis.originWorld.y);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "#15803d";
      ctx.beginPath();
      ctx.moveTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y - 5000);
      ctx.lineTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y + 5000);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Precompute per-card symbol port anchors so Links attach cleanly to exact equation rows
  const portAnchors = new Map<string, PortAnchors>();
  for (const card of Object.values(doc.cards)) {
    portAnchors.set(card.id, computeCardPortAnchors(card, snap.cards[card.id]));
  }

  const linkEvalMap = new Map<string, LinkEval>();
  for (const le of snap.links) linkEvalMap.set(le.linkId, le);

  const upstreamSet = new Set(state.impact?.upstream ?? []);
  const downstreamSet = new Set(state.impact?.downstream ?? []);
  const focusId = state.impact?.focusCardId ?? null;

  // 1. Paint Bezier Links anchored to exact symbol rows
  for (const link of Object.values(doc.links)) {
    const fromCard = doc.cards[link.from.cardId];
    const toCard = doc.cards[link.to.cardId];
    if (!fromCard || !toCard) continue;

    const fromH = computeCardHeight(fromCard, snap.cards[fromCard.id]);
    const toH = computeCardHeight(toCard, snap.cards[toCard.id]);
    const start =
      (link.from.anchor === "symbol" &&
        portAnchors.get(fromCard.id)?.out.get(link.from.symbol)) || {
        x: fromCard.bounds.x + fromCard.bounds.width,
        y: fromCard.bounds.y + fromH * 0.5,
      };
    const end =
      (link.to.anchor === "symbol" &&
        portAnchors.get(toCard.id)?.in.get(link.to.symbol)) || {
        x: toCard.bounds.x,
        y: toCard.bounds.y + toH * 0.5,
      };
    const handle = Math.max(48, Math.min(220, Math.abs(end.x - start.x) * 0.45));
    const cp1 = { x: start.x + handle, y: start.y };
    const cp2 = { x: end.x - handle, y: end.y };
    const midpoint = {
      x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
      y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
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

    ctx.save();
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.15 : link.muted ? 0.35 : 0.94;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);

    let stroke = "#646873";
    if (isLinkSelected) stroke = "#1a1c20";
    else if (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle") {
      stroke = "#dc2626";
    } else if (focusId && (toCard.id === focusId || upstreamSet.has(fromCard.id))) {
      stroke = "#d97706";
    } else if (focusId && (fromCard.id === focusId || downstreamSet.has(toCard.id))) {
      stroke = "#0284c7";
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = isLinkSelected ? 2.8 : isHighlighted ? 2.1 : 1.4;
    if (link.muted) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Precision port dots & directional arrowhead at target
    ctx.fillStyle = stroke;
    ctx.beginPath();
    ctx.arc(start.x, start.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - 7, end.y - 3.6);
    ctx.lineTo(end.x - 7, end.y + 3.6);
    ctx.closePath();
    ctx.fill();

    const label = le && le.formatted && le.formatted !== "—" ? compactValueText(le.formatted) : "·";
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(label).width;
    const pw = Math.max(22, tw + 12);
    const ph = 18;
    const px = midpoint.x - pw / 2;
    const py = midpoint.y - ph / 2;
    roundRect(ctx, px, py, pw, ph, 9);
    ctx.fillStyle = isLinkSelected
      ? "#1a1c20"
      : le?.status === "unit-mismatch"
        ? "#fee2e2"
        : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = isLinkSelected
      ? "#ffffff"
      : le?.status === "unit-mismatch"
        ? "#dc2626"
        : "#1a1c20";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + 6, py + ph / 2 + 0.5);

    hitRegions.push({
      kind: "link",
      cardId: fromCard.id,
      linkId: link.id,
      rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 },
    });
    ctx.restore();
  }

  // 1b. Draft wire being dragged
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
    ctx.strokeStyle = dl.snappedTarget ? "#15803d" : "#0284c7";
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Paint Unified 3-Plane Cards
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id];
    const baseCe = state.baselineSnap?.cards[card.id];
    const isSelected = state.selectedCardIds.has(card.id);
    const isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
    const isUpstream = upstreamSet.has(card.id);
    const isDownstream = downstreamSet.has(card.id);
    const dimByFocus =
      focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
    const dimByTag = state.activeTag !== null && !cardHasTag(card, state.activeTag);

    const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);
    const dimByBlink = state.blinkActive && !blinkChanged;

    ctx.save();
    let cardAlpha = 1.0;
    if (dimByTag) cardAlpha = 0.15;
    else if (dimByFocus) cardAlpha = 0.24;
    else if (dimByBlink) cardAlpha = 0.55;
    else if (card.muted || ce?.status.state === "muted") cardAlpha = 0.45;
    ctx.globalAlpha = cardAlpha;

    // Resolve effective activeCount across active Cases so N-1 shows `3/4×`!
    let effectiveActiveCount = card.activeCount ?? card.count;
    for (const cid of snap.activeCases) {
      const kase = doc.cases.find((k) => k.id === cid);
      const ov = kase?.activeCounts[card.id];
      if (ov !== undefined) effectiveActiveCount = ov;
    }

    drawCard(ctx, card, ce, baseCe, {
      isSelected,
      isHovered,
      isUpstream,
      isDownstream,
      isProposalAffected: state.proposalCardIds.has(card.id),
      effectiveActiveCount,
      lens: state.lens,
      blinkActive: state.blinkActive,
      blinkChanged,
      globalPlanes: state.globalPlanes,
      imageCache: state.imageCache,
      hitRegions,
    });
    ctx.restore();
  }

  if (state.marquee) {
    const m = state.marquee;
    ctx.save();
    ctx.fillStyle = "rgba(2, 132, 199, 0.08)";
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = 1 / camera.zoom;
    ctx.fillRect(m.x, m.y, m.width, m.height);
    ctx.strokeRect(m.x, m.y, m.width, m.height);
    ctx.restore();
  }

  if (state.probe) drawProbeHud(ctx, state.probe);
  ctx.restore();

  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu);
  if (state.scrubLabel) {
    ctx.save();
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 20;
    roundRect(ctx, width / 2 - tw / 2, 58, tw, 24, 12);
    ctx.fillStyle = "#1a1c20";
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(state.scrubLabel, width / 2 - tw / 2 + 10, 70);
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
  if (card.model.tabs.length > 0) curY += 22;
  if (tab) {
    for (let i = 0; i < tab.lines.length; i++) {
      const line = tab.lines[i];
      const m = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
      if (m) {
        out.set(m[1], { x: card.bounds.x + card.bounds.width, y: curY + 8 });
      }
      // Also allow any referenced symbol on the RHS to snap an incoming port on the left edge
      const rhs = line.split(/[:=<>≤≥]+/).slice(1).join(" ");
      for (const tok of rhs.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
        if (!inn.has(tok[1])) {
          inn.set(tok[1], { x: card.bounds.x, y: curY + 8 });
        }
      }
      if (m && !inn.has(m[1])) {
        inn.set(m[1], { x: card.bounds.x, y: curY + 8 });
      }
      curY += 24;
    }
  }
  return { out, in: inn };
}

function cardChangedFromBaseline(
  ce: CardEval | undefined,
  baseCe: CardEval | undefined,
): boolean {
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
  // Compact `55 kW [53 kW..57 kW]` -> `55 kW ±2` for clean pixel budgets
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
    isSelected: boolean;
    isHovered: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    isProposalAffected: boolean;
    effectiveActiveCount: number;
    lens: ShadingLens;
    blinkActive: boolean;
    blinkChanged: boolean;
    globalPlanes: [boolean, boolean, boolean];
    imageCache: Map<string, HTMLImageElement>;
    hitRegions: HitRegion[];
  },
): void {
  const x = card.bounds.x;
  const y = card.bounds.y;
  const w = card.bounds.width;
  const h = computeCardHeight(card, ce);
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.06)";
  ctx.shadowBlur = opts.isSelected ? 16 : 8;
  ctx.shadowOffsetY = 2;
  roundRect(ctx, x, y, w, h, 8);
  ctx.fillStyle = opts.blinkChanged ? "#fffbeb" : "#ffffff";
  ctx.fill();
  ctx.restore();

  // Margin lens: 4px left criticality bar
  if (opts.lens === "margin" && (hasFail || hasPass)) {
    ctx.save();
    roundRect(ctx, x, y, 4, h, 2);
    ctx.fillStyle = hasFail ? "#dc2626" : "#15803d";
    ctx.fill();
    ctx.restore();
  }

  // On-canvas Agent Proposal Diff halo
  if (opts.isProposalAffected) {
    ctx.save();
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, 11);
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  let border = "#d9d6cc";
  let lineWidth = 1.1;
  if (opts.isSelected) {
    border = "#16181d";
    lineWidth = 2;
  } else if (opts.blinkChanged) {
    border = "#d97706";
    lineWidth = 2;
  } else if (hasFail) {
    border = "#dc2626";
    lineWidth = 1.6;
  } else if (opts.isUpstream) {
    border = "#d97706";
    lineWidth = 1.6;
  } else if (opts.isDownstream) {
    border = "#0284c7";
    lineWidth = 1.6;
  }
  roundRect(ctx, x, y, w, h, 9);
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Plane 0: Base Visual
  if (opts.globalPlanes[0] && card.planes[0]?.visible && card.visual?.type === "media") {
    const img = opts.imageCache.get(card.visual.asset);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha *= card.planes[0].opacity;
      roundRect(ctx, x + 2, y + 30, w - 4, h - 32, 6);
      ctx.clip();
      ctx.drawImage(img, x + 2, y + 30, w - 4, h - 32);
      ctx.restore();
    }
  }

  // Header right badges first (pixel-budgeted!)
  let rightCursor = x + w - 10;
  if (card.muted || ce?.status.state === "muted") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", "#e5e7eb", "#4b5563");
  } else if (hasFail) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", "#fee2e2", "#dc2626");
  } else if (hasPass) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", "#dcfce7", "#15803d");
  }
  const isDegradedCount = opts.effectiveActiveCount < card.count;
  const countLabel = isDegradedCount
    ? `${opts.effectiveActiveCount}/${card.count}×`
    : `${card.count}×`;
  const countX = drawRightBadge(
    ctx,
    rightCursor - 4,
    y + 17,
    countLabel,
    isDegradedCount ? "#fef3c7" : "#f3f2ec",
    isDegradedCount ? "#b45309" : "#4b5563",
  );
  opts.hitRegions.push({
    kind: "count",
    cardId: card.id,
    rect: { x: countX, y: y + 8, width: rightCursor - 4 - countX, height: 18 },
  });

  // Pixel-clipped Card Title (double-click to rename!)
  const maxTitleW = Math.max(40, countX - x - 18);
  ctx.font = FONT_SANS;
  ctx.fillStyle = "#1a1c20";
  ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, card.name, maxTitleW), x + 12, y + 17);
  opts.hitRegions.push({
    kind: "title",
    cardId: card.id,
    rect: { x: x + 8, y: y + 4, width: maxTitleW, height: 24 },
  });

  ctx.beginPath();
  ctx.moveTo(x, y + 30);
  ctx.lineTo(x + w, y + 30);
  ctx.strokeStyle = "#eceae2";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Plane 2: Live Model
  if (opts.globalPlanes[2] && card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];

    let curY = y + 40;
    // Tab bar + inline "+ tab" chip
    let tx = x + 10;
    ctx.font = FONT_SMALL;
    for (const t of card.model.tabs) {
      const tw = ctx.measureText(t.name).width + 12;
      const active = t.id === activeTabId;
      roundRect(ctx, tx, curY - 4, tw, 17, 4);
      ctx.fillStyle = active ? "#1a1c20" : "#efede6";
      ctx.fill();
      ctx.fillStyle = active ? "#ffffff" : "#4b5563";
      ctx.textBaseline = "middle";
      ctx.fillText(t.name, tx + 6, curY + 4.5);
      opts.hitRegions.push({
        kind: "tab",
        cardId: card.id,
        tabId: t.id,
        rect: { x: tx, y: curY - 4, width: tw, height: 17 },
      });
      tx += tw + 5;
    }
    if (opts.isHovered || opts.isSelected) {
      roundRect(ctx, tx, curY - 4, 18, 17, 4);
      ctx.fillStyle = "#efede6";
      ctx.fill();
      ctx.fillStyle = "#646873";
      ctx.fillText("+", tx + 6, curY + 4.5);
    }
    opts.hitRegions.push({
      kind: "addTab",
      cardId: card.id,
      rect: { x: tx, y: curY - 4, width: 18, height: 17 },
    });
    curY += 23;

    if (tab) {
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const rowH = 24;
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

        // Measure & paint right badge first so left text never collides!
        let badgeLeftX = x + w - 14;
        if (gate) {
          const margin =
            gate.marginPct !== undefined && gate.marginPct !== null
              ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%`
              : "";
          const badgeText = `${gate.pass ? "✓" : "✕"}${margin}`;
          badgeLeftX = drawRightBadge(
            ctx,
            x + w - 10,
            curY + 8,
            badgeText,
            gate.pass ? "#dcfce7" : "#fee2e2",
            gate.pass ? "#15803d" : "#dc2626",
          );
          // Inline horizontal margin gauge bar to the left of the gate badge
          const gaugeW = 28;
          const gaugeH = 4;
          const gx = badgeLeftX - gaugeW - 6;
          const gy = curY + 6;
          roundRect(ctx, gx, gy, gaugeW, gaugeH, 2);
          ctx.fillStyle = "#eceae2";
          ctx.fill();
          const mp = gate.marginPct ?? (gate.pass ? 25 : -25);
          const frac = Math.min(1, Math.max(0.14, Math.abs(mp) / 60));
          roundRect(ctx, gx, gy, gaugeW * frac, gaugeH, 2);
          ctx.fillStyle = !gate.pass ? "#dc2626" : mp < 15 ? "#d97706" : "#15803d";
          ctx.fill();
          badgeLeftX = gx - 4;

          opts.hitRegions.push({
            kind: "gate",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            rect: { x: gx, y: curY, width: x + w - 10 - gx, height: 18 },
          });
        } else if (symEval && symName) {
          const valChanged =
            opts.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted);
          const hasUncertainty = compact.includes("±");
          const badgeLabel =
            opts.lens === "provenance" && isSacred
              ? `🔒 ${compact}`
              : isBoundOverride
                ? `● ${compact}`
                : compact;

          if (valChanged || isBoundOverride || (opts.lens === "provenance" && isSacred)) {
            const badgeBg = valChanged
              ? "#fef3c7"
              : isBoundOverride
                ? "#e0f2fe"
                : "#fef3c7";
            const badgeFg = valChanged
              ? "#b45309"
              : isBoundOverride
                ? "#0369a1"
                : "#92400e";
            badgeLeftX = drawRightBadge(ctx, x + w - 12, curY + 8, badgeLabel, badgeBg, badgeFg);
          } else if (isLiteral && !isSacred) {
            // Tactile recessed scrub pill for editable literal inputs
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const pw = tw + 12;
            const px = x + w - 12 - pw;
            roundRect(ctx, px, curY, pw, 17, 4);
            ctx.fillStyle = "#faf9f5";
            ctx.fill();
            ctx.strokeStyle = opts.isHovered ? "#94a3b8" : "#dcd9cf";
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = "#16181d";
            ctx.textBaseline = "middle";
            ctx.fillText(badgeLabel, px + 6, curY + 8.5);
            badgeLeftX = px;
          } else {
            // Clean borderless readout for derived outputs (with secondary-toned `±` + micro whisker)
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const px = x + w - 14 - tw;
            ctx.textBaseline = "middle";
            if (hasUncertainty) {
              const [mainPart, uncPart] = badgeLabel.split("±");
              ctx.fillStyle = "#16181d";
              ctx.fillText(mainPart, px, curY + 7);
              const mw = ctx.measureText(mainPart).width;
              ctx.fillStyle = "#646873";
              ctx.fillText(`±${uncPart}`, px + mw, curY + 7);
              // Micro uncertainty whisker bar underneath
              const uy = curY + 15.5;
              ctx.strokeStyle = "#cbd5e1";
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(px + 2, uy);
              ctx.lineTo(px + tw - 2, uy);
              ctx.stroke();
              ctx.fillStyle = "#0284c7";
              ctx.fillRect(px + tw * 0.35, uy - 1, tw * 0.3, 2);
            } else {
              ctx.fillStyle = "#16181d";
              ctx.fillText(badgeLabel, px, curY + 8.5);
            }
            badgeLeftX = px - 4;
          }

          // ONLY register scrub hit-region on tunable literal/ensemble assignments!
          if (!isSacred && isLiteral) {
            opts.hitRegions.push({
              kind: "scrub",
              cardId: card.id,
              tabId: tab.id,
              lineIndex: i,
              symbol: symName,
              rect: { x: badgeLeftX, y: curY, width: x + w - 12 - badgeLeftX, height: 18 },
            });
          }

          // Output handle on right edge (fades in on hover/wire-drag)
          if (opts.isHovered || opts.isSelected) {
            ctx.beginPath();
            ctx.arc(x + w, curY + 8, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = "#ffffff";
            ctx.fill();
            ctx.strokeStyle = "#0284c7";
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          opts.hitRegions.push({
            kind: "outHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x + w - 10, y: curY, width: 20, height: 18 },
          });
        }

        // Input handle on left edge when dragging a wire
        if (opts.isHovered && symName) {
          ctx.beginPath();
          ctx.arc(x, curY + 8, 4, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.strokeStyle = "#646873";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          opts.hitRegions.push({
            kind: "inHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x - 10, y: curY, width: 20, height: 18 },
          });
        }

        // Left equation text clipped strictly to pixel budget
        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        ctx.font =
          opts.lens === "provenance" && !isLiteral && !gate ? FONT_MONO_ITALIC : FONT_MONO;
        ctx.textBaseline = "middle";
        ctx.fillStyle = err
          ? "#dc2626"
          : opts.lens === "provenance" && !isLiteral && !gate
            ? "#0369a1"
            : "#374151";
        ctx.fillText(truncateToWidth(ctx, line, maxTextW), x + 12, curY + 8);

        opts.hitRegions.push({
          kind: "line",
          cardId: card.id,
          tabId: tab.id,
          lineIndex: i,
          rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH },
        });

        curY += rowH;
      }

      // Hover-revealed "+ add equation" trigger below lines (clean at rest!)
      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL;
        ctx.fillStyle = "#94a3b8";
        ctx.textBaseline = "middle";
        ctx.fillText("+ add equation", x + 12, curY + 6);
      }
      opts.hitRegions.push({
        kind: "addLine",
        cardId: card.id,
        tabId: tab.id,
        rect: { x: x + 8, y: curY - 2, width: 96, height: 18 },
      });
    }

    // Dedicated sparkline footer (expanded in Time lens!)
    const pts = ce?.telemetry.sparkline ?? [];
    if (pts.length >= 2 || opts.lens === "time") {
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
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (opts.lens === "time") {
        ctx.fillStyle = "#94a3b8";
        ctx.font = FONT_SMALL;
        ctx.fillText("steady-state (select Sequence case for time trace)", sx, sy + 10);
      }
    }
    ctx.restore();
  }

  // Plane 1: Attached normalized [u, v] Ink Markup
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

  // Bottom-right resize grip on selected/hovered card
  if (opts.isSelected || opts.isHovered) {
    ctx.strokeStyle = "#94a3b8";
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

function drawProbeHud(ctx: CanvasRenderingContext2D, probe: ProbeHudState): void {
  const sensRows = probe.sensitivities?.length ?? 0;
  const pw = 232;
  const ph = 32 + probe.lines.length * 16 + sensRows * 16 + (probe.ensemble ? 26 : 0);
  const px = probe.worldX + 14;
  const py = probe.worldY - ph / 2;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.16)";
  ctx.shadowBlur = 14;
  roundRect(ctx, px, py, pw, ph, 8);
  ctx.fillStyle = "rgba(26, 28, 32, 0.95)";
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = "#ffffff";
  ctx.font = FONT_SANS;
  ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, probe.title, pw - 20), px + 10, py + 8);

  let curY = py + 26;
  ctx.font = FONT_MONO;
  ctx.fillStyle = "#cbd5e1";
  for (const l of probe.lines) {
    ctx.fillText(truncateToWidth(ctx, l, pw - 20), px + 10, curY);
    curY += 16;
  }

  if (probe.sensitivities && probe.sensitivities.length > 0) {
    for (const s of probe.sensitivities) {
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(`∂ ${s.label}`, px + 10, curY);
      const barW = Math.min(70, Math.abs(s.elasticity) * 40);
      ctx.fillStyle = s.elasticity >= 0 ? "#f59e0b" : "#38bdf8";
      ctx.fillRect(px + pw - 10 - barW, curY + 3, barW, 8);
      curY += 16;
    }
  }

  if (probe.ensemble) {
    const { min, nominal, max } = probe.ensemble;
    const span = Math.max(1e-9, max - min);
    const nomT = (nominal - min) / span;
    ctx.fillStyle = "#334155";
    roundRect(ctx, px + 10, curY + 6, pw - 20, 6, 3);
    ctx.fill();
    ctx.fillStyle = "#38bdf8";
    roundRect(ctx, px + 10, curY + 6, (pw - 20) * nomT, 6, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px + 10 + (pw - 20) * nomT, curY + 9, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  ctx.restore();
}

function drawRadialPieMenu(ctx: CanvasRenderingContext2D, pie: PieMenuState): void {
  const wedges: { lens: ShadingLens; label: string; dx: number; dy: number }[] = [
    { lens: "schematic", label: "Schematic", dx: 0, dy: -64 },
    { lens: "margin", label: "Margin", dx: 82, dy: 0 },
    { lens: "provenance", label: "Provenance", dx: 0, dy: 64 },
    { lens: "time", label: "Time / Axis", dx: -82, dy: 0 },
  ];
  ctx.save();
  ctx.beginPath();
  ctx.arc(pie.screenX, pie.screenY, 18, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(26, 28, 32, 0.85)";
  ctx.fill();

  for (const w of wedges) {
    const cx = pie.screenX + w.dx;
    const cy = pie.screenY + w.dy;
    const active = pie.hovered === w.lens;
    const bw = 88;
    const bh = 28;
    roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 14);
    ctx.fillStyle = active ? "#0284c7" : "rgba(26, 28, 32, 0.92)";
    ctx.fill();
    ctx.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,0.2)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = FONT_SANS;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(w.label, cx, cy);
  }
  ctx.textAlign = "left";
  ctx.restore();
}

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxW) end--;
  return `${text.slice(0, end)}…`;
}

function drawRightBadge(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  centerY: number,
  text: string,
  bg: string,
  fg: string,
): number {
  ctx.font = FONT_MONO_BOLD;
  const tw = ctx.measureText(text).width;
  const pw = tw + 10;
  const ph = 16;
  const px = rightX - pw;
  const py = centerY - ph / 2;
  roundRect(ctx, px, py, pw, ph, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, px + 5, centerY + 0.5);
  return px;
}

function drawDotGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
): void {
  const step = 28 * camera.zoom;
  if (step < 8) return;
  const offsetX = ((camera.x % step) + step) % step;
  const offsetY = ((camera.y % step) + step) % step;
  ctx.fillStyle = "#d5d2c8";
  for (let gx = offsetX; gx < width; gx += step) {
    for (let gy = offsetY; gy < height; gy += step) {
      ctx.fillRect(gx, gy, 1.4, 1.4);
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function cardHasTag(card: Card | undefined, tag: string): boolean {
  return Boolean(card && card.tags.includes(tag));
}
