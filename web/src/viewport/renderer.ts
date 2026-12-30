import type {
  Card,
  CardEval,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  LinkEval,
  Rect,
  RoutedLink,
} from "../engine/generated/index.ts";

export type ShadingLens = "schematic" | "margin" | "provenance" | "time";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface HitRegion {
  kind: "tab" | "line";
  cardId: string;
  tabId: string;
  lineIndex?: number;
  rect: Rect; // world space
}

export interface RenderState {
  doc: Document;
  snap: EvaluatedSnapshot;
  routedLinks: RoutedLink[];
  camera: Camera;
  selectedCardIds: Set<string>;
  impact: ImpactGraph | null;
  activeTag: string | null;
  lens: ShadingLens;
  blinkActive: boolean;
  marquee: Rect | null;
  imageCache: Map<string, HTMLImageElement>;
}

const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SMALL = '500 10px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_MONO = '400 11.5px "JetBrains Mono", ui-monospace, monospace';
const FONT_MONO_BOLD = '600 11px "JetBrains Mono", ui-monospace, monospace';

/**
 * Immediate-mode Canvas2D renderer: paints grid, links, 3-plane cards, margin heatmaps,
 * cross-highlight halos, sparklines, and marquee in one pass — zero DOM-per-card overhead.
 */
export function renderCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState,
): HitRegion[] {
  const { doc, snap, routedLinks, camera } = state;
  const hitRegions: HitRegion[] = [];

  ctx.save();
  ctx.fillStyle = "#f6f5f0";
  ctx.fillRect(0, 0, width, height);

  drawDotGrid(ctx, width, height, camera);

  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const linkEvalMap = new Map<string, LinkEval>();
  for (const le of snap.links) linkEvalMap.set(le.linkId, le);

  const upstreamSet = new Set(state.impact?.upstream ?? []);
  const downstreamSet = new Set(state.impact?.downstream ?? []);
  const focusId = state.impact?.focusCardId ?? null;

  // 1. Paint Bezier Links + Flow Pills
  for (const rl of routedLinks) {
    const link = doc.links[rl.linkId];
    if (!link) continue;
    const le = linkEvalMap.get(rl.linkId);
    const fromId = link.from.cardId;
    const toId = link.to.cardId;

    const isHighlighted =
      focusId !== null &&
      (fromId === focusId ||
        toId === focusId ||
        upstreamSet.has(fromId) ||
        downstreamSet.has(toId));
    const dimByFocus = focusId !== null && !isHighlighted;
    const dimByTag =
      state.activeTag !== null &&
      !cardHasTag(doc.cards[fromId], state.activeTag) &&
      !cardHasTag(doc.cards[toId], state.activeTag);

    ctx.save();
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.16 : link.muted ? 0.35 : 0.92;
    ctx.beginPath();
    ctx.moveTo(rl.start.x, rl.start.y);
    ctx.bezierCurveTo(rl.cp1.x, rl.cp1.y, rl.cp2.x, rl.cp2.y, rl.end.x, rl.end.y);

    let stroke = "#646873";
    if (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle") {
      stroke = "#dc2626";
    } else if (focusId && (toId === focusId || upstreamSet.has(fromId))) {
      stroke = "#d97706"; // amber upstream driver
    } else if (focusId && (fromId === focusId || downstreamSet.has(toId))) {
      stroke = "#0284c7"; // cyan downstream dependent
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = isHighlighted ? 2.2 : 1.5;
    if (link.muted) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Flow pill at midpoint
    if (le && le.formatted && le.formatted !== "—") {
      ctx.font = FONT_MONO_BOLD;
      const label = le.formatted;
      const tw = ctx.measureText(label).width;
      const pw = tw + 12;
      const ph = 18;
      const px = rl.midpoint.x - pw / 2;
      const py = rl.midpoint.y - ph / 2;
      roundRect(ctx, px, py, pw, ph, 9);
      ctx.fillStyle = le.status === "unit-mismatch" ? "#fee2e2" : "#ffffff";
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = le.status === "unit-mismatch" ? "#dc2626" : "#1a1c20";
      ctx.textBaseline = "middle";
      ctx.fillText(label, px + 6, py + ph / 2 + 0.5);
    }
    ctx.restore();
  }

  // 2. Paint Unified 3-Plane Cards
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id];
    const isSelected = state.selectedCardIds.has(card.id);
    const isUpstream = upstreamSet.has(card.id);
    const isDownstream = downstreamSet.has(card.id);
    const dimByFocus =
      focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
    const dimByTag = state.activeTag !== null && !cardHasTag(card, state.activeTag);

    ctx.save();
    let cardAlpha = 1.0;
    if (dimByTag) cardAlpha = 0.16;
    else if (dimByFocus) cardAlpha = 0.24;
    else if (card.muted || ce?.status.state === "muted") cardAlpha = 0.45;
    ctx.globalAlpha = cardAlpha;

    drawCard(ctx, card, ce, {
      isSelected,
      isUpstream,
      isDownstream,
      lens: state.lens,
      blinkActive: state.blinkActive,
      imageCache: state.imageCache,
      hitRegions,
    });
    ctx.restore();
  }

  // 3. Marquee selection box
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

  ctx.restore();
  return hitRegions;
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  opts: {
    isSelected: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    lens: ShadingLens;
    blinkActive: boolean;
    imageCache: Map<string, HTMLImageElement>;
    hitRegions: HitRegion[];
  },
): void {
  const { x, y, width: w, height: h } = card.bounds;
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;

  // Card surface + shadow
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.06)";
  ctx.shadowBlur = opts.isSelected ? 16 : 8;
  ctx.shadowOffsetY = 2;
  roundRect(ctx, x, y, w, h, 8);

  // Shading lens background tint
  let bg = "#ffffff";
  if (opts.lens === "margin") {
    if (hasFail) bg = "#fef2f2";
    else if (hasPass) bg = "#f0fdf4";
  } else if (opts.blinkActive) {
    bg = "#fffbeb";
  }
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  // Border (color reserved for selection, cross-highlight, or violation)
  let border = "#d9d6cc";
  let lineWidth = 1.2;
  if (opts.isSelected) {
    border = "#1a1c20";
    lineWidth = 2;
  } else if (hasFail) {
    border = "#dc2626";
    lineWidth = 1.8;
  } else if (opts.isUpstream) {
    border = "#d97706";
    lineWidth = 1.8;
  } else if (opts.isDownstream) {
    border = "#0284c7";
    lineWidth = 1.8;
  }
  roundRect(ctx, x, y, w, h, 8);
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Plane 0: Base Visual (Media image if present)
  if (card.planes[0]?.visible && card.visual?.type === "media") {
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

  // Header bar
  ctx.fillStyle = "#1a1c20";
  ctx.font = FONT_SANS;
  ctx.textBaseline = "middle";
  ctx.fillText(card.name, x + 12, y + 17);

  // Count badge (if > 1) or Muted badge
  let rightCursor = x + w - 10;
  if (card.muted || ce?.status.state === "muted") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", "#e5e7eb", "#4b5563");
  } else if (hasFail) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", "#fee2e2", "#dc2626");
  } else if (hasPass) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", "#dcfce7", "#15803d");
  }
  if (card.count !== 1) {
    drawRightBadge(ctx, rightCursor - 4, y + 17, `${card.count}×`, "#f3f2ec", "#1a1c20");
  }

  // Hairline divider
  ctx.beginPath();
  ctx.moveTo(x, y + 30);
  ctx.lineTo(x + w, y + 30);
  ctx.strokeStyle = "#eceae2";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Plane 2: Live Model (Tabs + Equations + Values + Gates + Sparkline)
  if (card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];

    let curY = y + 40;
    // Tab pills when > 1 tab
    if (card.model.tabs.length > 1) {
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
      curY += 22;
    }

    if (tab) {
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const rowH = 21;
      for (let i = 0; i < tab.lines.length; i++) {
        const line = tab.lines[i];
        if (curY + rowH > y + h - 6) break;

        opts.hitRegions.push({
          kind: "line",
          cardId: card.id,
          tabId: tab.id,
          lineIndex: i,
          rect: { x: x + 8, y: curY - 2, width: w - 16, height: rowH },
        });

        const gate = gateByLine.get(i);
        const err = ce?.errors[i];
        const symMatch = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
        const symEval = symMatch ? ce?.symbols[symMatch[1]] : undefined;
        const symMeta = symMatch ? card.model.symbols[symMatch[1]] : undefined;

        ctx.font = FONT_MONO;
        ctx.textBaseline = "middle";
        ctx.fillStyle = err ? "#dc2626" : "#1a1c20";
        const displayLine = line.length > 26 ? `${line.slice(0, 25)}…` : line;
        ctx.fillText(displayLine, x + 12, curY + 8);

        if (gate) {
          const margin =
            gate.marginPct !== undefined && gate.marginPct !== null
              ? ` (${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%)`
              : "";
          drawRightBadge(
            ctx,
            x + w - 10,
            curY + 8,
            `${gate.pass ? "✓" : "✕"}${margin}`,
            gate.pass ? "#dcfce7" : "#fee2e2",
            gate.pass ? "#15803d" : "#dc2626",
          );
        } else if (symEval) {
          const badgeBg =
            opts.lens === "provenance" && symMeta?.lock === "sacred"
              ? "#fef3c7"
              : "#f3f2ec";
          const badgeFg =
            opts.lens === "provenance" && symMeta?.lock === "sacred"
              ? "#92400e"
              : "#1a1c20";
          drawRightBadge(ctx, x + w - 10, curY + 8, symEval.formatted, badgeBg, badgeFg);
        }

        curY += rowH;
      }
    }

    // Optional sparkline in Time lens or when sequence telemetry exists
    const pts = ce?.telemetry.sparkline ?? [];
    if (pts.length >= 2) {
      const sx = x + 12;
      const sy = y + h - 22;
      const sw = w - 24;
      const sh = 14;
      ctx.beginPath();
      pts.forEach((v, idx) => {
        const px = sx + (idx / (pts.length - 1)) * sw;
        const py = sy + sh - v * sh;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Plane 1: Attached normalized [u, v] Ink Markup
  if (card.planes[1]?.visible && card.markup.length > 0) {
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
