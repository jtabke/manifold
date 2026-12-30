import type {
  Card,
  CardEval,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  LinkEval,
  Point2D,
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
  kind: "tab" | "line" | "scrub" | "gate" | "outHandle";
  cardId: string;
  tabId: string;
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
}

export interface ProbeHudState {
  worldX: number;
  worldY: number;
  title: string;
  lines: string[];
  ensemble?: { min: number; nominal: number; max: number; draws: number[] };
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
  draftLink: DraftLinkState | null;
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  imageCache: Map<string, HTMLImageElement>;
}

const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SMALL = '500 10px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_MONO = '400 11.5px "JetBrains Mono", ui-monospace, monospace';
const FONT_MONO_BOLD = '600 11px "JetBrains Mono", ui-monospace, monospace';

/**
 * Immediate-mode Canvas2D renderer: paints grid, links, 3-plane cards, scrub handles,
 * margin heatmaps, cross-highlight halos, live probe HUD, and Z radial pie in one pass.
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
      stroke = "#d97706";
    } else if (focusId && (fromId === focusId || downstreamSet.has(toId))) {
      stroke = "#0284c7";
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = isHighlighted ? 2.2 : 1.5;
    if (link.muted) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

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

  // 1b. Draft wire being dragged directly from a symbol handle
  if (state.draftLink) {
    const dl = state.draftLink;
    const handle = Math.max(48, Math.abs(dl.cursorWorld.x - dl.startWorld.x) * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dl.startWorld.x, dl.startWorld.y);
    ctx.bezierCurveTo(
      dl.startWorld.x + handle,
      dl.startWorld.y,
      dl.cursorWorld.x - handle,
      dl.cursorWorld.y,
      dl.cursorWorld.x,
      dl.cursorWorld.y,
    );
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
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

  // 4. Live Probe HUD painted beside hovered Link/Card (world space)
  if (state.probe) {
    drawProbeHud(ctx, state.probe);
  }

  ctx.restore();

  // 5. Screen-space overlays: Z Viewport Shading Radial Pie & Scrub HUD
  if (state.pieMenu) {
    drawRadialPieMenu(ctx, state.pieMenu);
  }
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

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.06)";
  ctx.shadowBlur = opts.isSelected ? 16 : 8;
  ctx.shadowOffsetY = 2;
  roundRect(ctx, x, y, w, h, 8);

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

  // Plane 0: Base Visual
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

  // Header
  ctx.fillStyle = "#1a1c20";
  ctx.font = FONT_SANS;
  ctx.textBaseline = "middle";
  ctx.fillText(card.name, x + 12, y + 17);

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

  ctx.beginPath();
  ctx.moveTo(x, y + 30);
  ctx.lineTo(x + w, y + 30);
  ctx.strokeStyle = "#eceae2";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Plane 2: Live Model
  if (card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];

    let curY = y + 40;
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
      const rowH = 22;
      for (let i = 0; i < tab.lines.length; i++) {
        const line = tab.lines[i];
        if (curY + rowH > y + h - 6) break;

        opts.hitRegions.push({
          kind: "line",
          cardId: card.id,
          tabId: tab.id,
          lineIndex: i,
          rect: { x: x + 8, y: curY - 2, width: w - 84, height: rowH },
        });

        const gate = gateByLine.get(i);
        const err = ce?.errors[i];
        const symMatch = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
        const symName = symMatch?.[1];
        const symEval = symName ? ce?.symbols[symName] : undefined;
        const symMeta = symName ? card.model.symbols[symName] : undefined;
        const isSacred = symMeta?.lock === "sacred";

        ctx.font = FONT_MONO;
        ctx.textBaseline = "middle";
        ctx.fillStyle = err ? "#dc2626" : "#1a1c20";
        const displayLine = line.length > 24 ? `${line.slice(0, 23)}…` : line;
        ctx.fillText(displayLine, x + 12, curY + 8);

        if (gate) {
          const margin =
            gate.marginPct !== undefined && gate.marginPct !== null
              ? ` (${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%)`
              : "";
          const badgeText = `${gate.pass ? "✓" : "✕"}${margin}`;
          const bx = drawRightBadge(
            ctx,
            x + w - 10,
            curY + 8,
            badgeText,
            gate.pass ? "#dcfce7" : "#fee2e2",
            gate.pass ? "#15803d" : "#dc2626",
          );
          opts.hitRegions.push({
            kind: "gate",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            rect: { x: bx, y: curY, width: x + w - 10 - bx, height: 18 },
          });
        } else if (symEval && symName) {
          const badgeBg =
            opts.lens === "provenance" && isSacred
              ? "#fef3c7"
              : "#f3f2ec";
          const badgeFg =
            opts.lens === "provenance" && isSacred
              ? "#92400e"
              : "#1a1c20";
          const bx = drawRightBadge(ctx, x + w - 14, curY + 8, symEval.formatted, badgeBg, badgeFg);

          // Scrub handle on Tunable numeric badges (Photoshop/Blender scrubby drag!)
          if (!isSacred) {
            opts.hitRegions.push({
              kind: "scrub",
              cardId: card.id,
              tabId: tab.id,
              lineIndex: i,
              symbol: symName,
              rect: { x: bx, y: curY, width: x + w - 14 - bx, height: 18 },
            });
          }

          // Output wire dot handle on right edge for zero-ceremony symbol-to-symbol wiring
          ctx.beginPath();
          ctx.arc(x + w, curY + 8, 4, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.strokeStyle = "#646873";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          opts.hitRegions.push({
            kind: "outHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x + w - 8, y: curY, width: 16, height: 16 },
          });
        }

        curY += rowH;
      }
    }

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

  // Plane 1: Normalized [u, v] Ink Markup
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

function drawProbeHud(ctx: CanvasRenderingContext2D, probe: ProbeHudState): void {
  const pw = 210;
  const ph = 32 + probe.lines.length * 16 + (probe.ensemble ? 26 : 0);
  const px = probe.worldX + 14;
  const py = probe.worldY - ph / 2;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.14)";
  ctx.shadowBlur = 14;
  roundRect(ctx, px, py, pw, ph, 8);
  ctx.fillStyle = "rgba(26, 28, 32, 0.94)";
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = "#ffffff";
  ctx.font = FONT_SANS;
  ctx.textBaseline = "top";
  ctx.fillText(probe.title, px + 10, py + 8);

  ctx.font = FONT_MONO;
  ctx.fillStyle = "#cbd5e1";
  probe.lines.forEach((l, idx) => {
    ctx.fillText(l, px + 10, py + 26 + idx * 16);
  });

  if (probe.ensemble) {
    const ey = py + 28 + probe.lines.length * 16;
    const { min, nominal, max } = probe.ensemble;
    const span = Math.max(1e-9, max - min);
    const nomT = (nominal - min) / span;
    ctx.fillStyle = "#334155";
    roundRect(ctx, px + 10, ey + 6, pw - 20, 6, 3);
    ctx.fill();
    ctx.fillStyle = "#38bdf8";
    roundRect(ctx, px + 10, ey + 6, (pw - 20) * nomT, 6, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px + 10 + (pw - 20) * nomT, ey + 9, 4, 0, Math.PI * 2);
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
