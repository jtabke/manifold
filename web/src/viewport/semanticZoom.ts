import type {
  Card,
  CardEval,
  Document,
  EvaluatedSnapshot,
  LinkEval,
  Point2D,
  Rect,
} from "../engine/generated/index.ts";
import {
  compactValueText,
  drawFormattedMath,
  formatScaledUnit,
  parseAnyQuantity,
  shortModuleName,
} from "./mathFormat.ts";
import type { CardPlotData } from "./overlays.ts";
import type { HitRegion } from "./renderer.ts";
import { roundRect, truncateToWidth, type ThemePalette } from "./theme.ts";

export interface SubsystemHull {
  tag: string;
  label: string;
  cardIds: string[];
  rect: Rect;
  passing: number;
  failing: number;
}

export function segmentIntersectsRect(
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

export function drawRoundedPolyline(ctx: CanvasRenderingContext2D, pts: Point2D[], radius: number): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    ctx.arcTo(curr.x, curr.y, next.x, next.y, Math.min(radius, d1 * 0.45, d2 * 0.45));
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
}

export function computeSubsystemHulls(
  doc: Document,
  snap: EvaluatedSnapshot,
  cardPlots: Map<string, CardPlotData>,
  heightOf: (card: Card, ce: CardEval | undefined, hasPlot: boolean) => number,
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
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let passing = 0, failing = 0;
    for (const c of cards) {
      const ch = heightOf(c, snap.cards[c.id], cardPlots.has(c.id));
      minX = Math.min(minX, c.bounds.x);
      minY = Math.min(minY, c.bounds.y);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      maxY = Math.max(maxY, c.bounds.y + ch);
      for (const g of snap.cards[c.id]?.gates ?? []) {
        if (g.pass) passing++;
        else failing++;
      }
    }
    const padX = 28, padY = 26;
    hulls.push({
      tag,
      label: tag.toUpperCase(),
      cardIds: cards.map((c) => c.id),
      rect: { x: minX - padX, y: minY - padY, width: maxX - minX + padX * 2, height: maxY - minY + padY * 2 },
      passing,
      failing,
    });
  }
  return hulls;
}

function computeHullBudgetSummary(hull: SubsystemHull, doc: Document, snap: EvaluatedSnapshot): string {
  // Domain-agnostic rollup: sum any symbol marked `rollup: "sum"`, and track peak non-rollup unit
  const rollupByUnit = new Map<string, number>();
  const peakByUnit = new Map<string, number>();
  for (const cid of hull.cardIds) {
    const ce = snap.cards[cid];
    const card = doc.cards[cid];
    if (!ce || card?.muted || ce.status.state === "muted") continue;
    for (const [sym, ev] of Object.entries(ce.symbols)) {
      const parsed = parseAnyQuantity(ev.formatted);
      if (!parsed || !parsed.baseUnit) continue;
      if (card?.model?.symbols[sym]?.rollup === "sum") {
        rollupByUnit.set(parsed.baseUnit, (rollupByUnit.get(parsed.baseUnit) ?? 0) + parsed.value);
      } else {
        peakByUnit.set(parsed.baseUnit, Math.max(peakByUnit.get(parsed.baseUnit) ?? 0, parsed.value));
      }
    }
  }
  const parts: string[] = [];
  for (const [u, v] of peakByUnit.entries()) {
    if (!rollupByUnit.has(u) && v > 0) {
      parts.push(formatScaledUnit(v, u));
      break;
    }
  }
  for (const [u, v] of rollupByUnit.entries()) {
    if (v > 0) parts.push(formatScaledUnit(v, u));
    if (parts.length >= 2) break;
  }
  return parts.join(" · ");
}

export function drawSubsystemHull(
  ctx: CanvasRenderingContext2D,
  hull: SubsystemHull,
  doc: Document,
  snap: EvaluatedSnapshot,
  cardPlots: Map<string, CardPlotData>,
  heightOf: (card: Card, ce: CardEval | undefined, hasPlot: boolean) => number,
  opts: {
    theme: ThemePalette;
    zoom: number;
    lod: 0 | 1 | 2;
    dimmed: boolean;
    isSelected?: boolean;
    isHovered?: boolean;
    selectedCardIds?: Set<string>;
    upstreamSet?: Set<string>;
    downstreamSet?: Set<string>;
    gateFlipRipples?: Map<string, { startMs: number; pass: boolean }>;
    shadowPrices?: Map<string, number> | null;
    previewMutedCards?: Set<string> | null;
    hitRegions: HitRegion[];
  },
): void {
  const { theme: t, zoom, lod } = opts;
  const r = hull.rect;
  const hasFail = hull.failing > 0;
  const isCardMuted = (id: string) =>
    Boolean(doc.cards[id]?.muted || opts.previewMutedCards?.has(id) || snap.cards[id]?.status.state === "muted");
  const allMuted = hull.cardIds.length > 0 && hull.cardIds.every(isCardMuted);
  const radius = Math.min(34, 12 / zoom);

  ctx.save();
  if (opts.dimmed) ctx.globalAlpha = 0.24;
  else if (allMuted) ctx.globalAlpha = 0.44;

  roundRect(ctx, r.x, r.y, r.width, r.height, radius);
  ctx.fillStyle = t.cardBg;
  ctx.globalAlpha *= lod === 2 ? 0.36 : lod === 1 ? 0.2 : 0.11;
  ctx.fill();

  ctx.globalAlpha = opts.dimmed ? 0.24 : allMuted ? 0.55 : 1;
  ctx.strokeStyle = opts.isSelected
    ? t.cardSelectedBorder
    : opts.isHovered && lod === 2
      ? t.accent
      : lod === 2
        ? t.cardBorder
        : t.divider;
  ctx.lineWidth = (opts.isSelected ? 2.0 : lod === 2 ? 1.2 : 1.0) / zoom;
  if (lod === 0 || allMuted) ctx.setLineDash([6 / zoom, 5 / zoom]);
  ctx.stroke();
  ctx.setLineDash([]);

  const fontPx = (lod === 2 ? 13 : 11.5) / zoom;
  const headerY = r.y - 16 / zoom;
  const headerX = r.x + 6 / zoom;

  ctx.font = `700 ${fontPx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = lod === 2 ? t.ink : t.inkMuted;
  ctx.textBaseline = "middle";
  const labelStr = `${hull.label}  ·  ${hull.cardIds.length}`;
  ctx.fillText(labelStr, headerX, headerY);

  let rightLimitX = r.x + r.width - 4 / zoom;
  if (allMuted) {
    const badgeText = "SHED";
    ctx.font = `600 ${(10 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const bw = ctx.measureText(badgeText).width + 12 / zoom;
    const bh = 18 / zoom;
    const bx = rightLimitX - bw;
    roundRect(ctx, bx, headerY - bh / 2, bw, bh, 4.5 / zoom);
    ctx.fillStyle = t.badgeNeutralBg;
    ctx.fill();
    ctx.fillStyle = t.badgeNeutralFg;
    ctx.fillText(badgeText, bx + 6 / zoom, headerY + 0.5 / zoom);
    rightLimitX = bx - 8 / zoom;
  } else if (lod >= 1 && hull.passing + hull.failing > 0) {
    const badgeText = hasFail ? `✕ ${hull.failing} FAIL` : `✓ ${hull.passing} PASS`;
    ctx.font = `600 ${(10 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const bw = ctx.measureText(badgeText).width + 12 / zoom;
    const bh = 18 / zoom;
    const bx = rightLimitX - bw;
    roundRect(ctx, bx, headerY - bh / 2, bw, bh, 4.5 / zoom);
    ctx.fillStyle = hasFail ? t.failBg : t.passBg;
    ctx.fill();
    ctx.fillStyle = hasFail ? t.failFg : t.passFg;
    ctx.fillText(badgeText, bx + 6 / zoom, headerY + 0.5 / zoom);
    rightLimitX = bx - 8 / zoom;
  }

  // Register header & body hit regions BEFORE mini-cards so mini-cards win clicks on top of the hull body
  opts.hitRegions.push({
    kind: "subsystemHeader",
    cardId: hull.cardIds[0],
    subsystemTag: hull.tag,
    rect: { x: r.x, y: r.y - 30 / zoom, width: r.width, height: 30 / zoom },
  });
  if (lod === 2) {
    opts.hitRegions.push({
      kind: "subsystem",
      cardId: hull.cardIds[0],
      subsystemTag: hull.tag,
      rect: r,
    });
  }

  if (lod === 2) {
    const budget = computeHullBudgetSummary(hull, doc, snap);
    if (budget && !allMuted) {
      ctx.font = `700 ${fontPx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      const budgetX = headerX + ctx.measureText(labelStr).width + 10 / zoom;
      const availW = rightLimitX - budgetX;
      if (availW > 36 / zoom) {
        ctx.font = `500 ${(10 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.fillStyle = t.inkMuted;
        ctx.fillText(truncateToWidth(ctx, budget, availW), budgetX, headerY + 0.5 / zoom);
      }
    }

    const nowMs = performance.now();
    for (const cid of hull.cardIds) {
      const card = doc.cards[cid];
      if (!card) continue;
      const ce = snap.cards[cid];
      const ch = heightOf(card, ce, cardPlots.has(cid));
      const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [];
      const cFail = failingGates.length > 0;
      const cPass = ce && ce.gates.length > 0 && !cFail;
      const cMuted = isCardMuted(cid);
      const cSelected = opts.selectedCardIds?.has(cid) ?? false;
      const cUp = opts.upstreamSet?.has(cid) ?? false;
      const cDown = opts.downstreamSet?.has(cid) ?? false;
      const shadowPct = opts.shadowPrices?.get(cid);

      ctx.save();
      if (cMuted) ctx.globalAlpha *= 0.45;
      roundRect(ctx, card.bounds.x, card.bounds.y, card.bounds.width, ch, 12);
      ctx.fillStyle = cFail ? t.failRowWash : t.cardBg;
      ctx.fill();
      ctx.strokeStyle = cSelected
        ? t.cardSelectedBorder
        : shadowPct !== undefined
          ? t.amberFg
          : cUp
            ? t.amberFg
            : cDown
              ? t.accent
              : cFail
                ? t.failFg
                : t.cardBorder;
      ctx.globalAlpha *= cSelected || shadowPct !== undefined || cUp || cDown ? 1 : cFail ? 0.55 : 0.78;
      ctx.lineWidth = (cSelected ? 2.0 : shadowPct !== undefined || cUp || cDown || cFail ? 1.5 : 1.0) / zoom;
      ctx.stroke();
      ctx.globalAlpha = opts.dimmed ? 0.24 : cMuted ? 0.45 : 1;

      // Subtle Shadow-Price Leverage badge in top-right when Pareto / Tension Field is active
      let nameRightLimit = card.bounds.x + card.bounds.width - 14;
      if (shadowPct !== undefined && shadowPct >= 5 && !cMuted) {
        const spText = `${shadowPct.toFixed(0)}%`;
        ctx.font = `700 ${Math.min(22, 8.2 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
        const sw = ctx.measureText(spText).width + 8 / zoom;
        const sh = 14 / zoom;
        const sx = card.bounds.x + card.bounds.width - 10 - sw;
        const sy = card.bounds.y + 10;
        roundRect(ctx, sx, sy, sw, sh, 3.5 / zoom);
        ctx.fillStyle = t.amberBg;
        ctx.fill();
        ctx.fillStyle = t.amberFg;
        ctx.textBaseline = "middle";
        ctx.fillText(spText, sx + 4 / zoom, sy + sh / 2 + 0.5 / zoom);
        nameRightLimit = sx - 6;
      }

      // 260ms expanding emerald/coral gate-flip bloom halo
      const ripple = opts.gateFlipRipples?.get(cid);
      if (ripple) {
        const p = Math.min(1, (nowMs - ripple.startMs) / 260);
        if (p < 1) {
          const expand = (p * 16) / zoom;
          ctx.save();
          ctx.globalAlpha = (1 - p) * 0.75;
          roundRect(
            ctx,
            card.bounds.x - expand,
            card.bounds.y - expand,
            card.bounds.width + expand * 2,
            ch + expand * 2,
            12 + expand,
          );
          ctx.strokeStyle = ripple.pass ? t.passFg : t.failFg;
          ctx.lineWidth = ((1 - p) * 3.5 + 1) / zoom;
          ctx.stroke();
          ctx.restore();
        }
      }

      const padX = 14;
      const topY = card.bounds.y + ch * 0.32;
      const botY = card.bounds.y + ch * 0.7;
      const dotR = 3.0 / zoom;
      ctx.fillStyle = cMuted ? t.inkSubtle : cFail ? t.failFg : cPass ? t.passFg : t.inkSubtle;
      ctx.beginPath();
      ctx.arc(card.bounds.x + padX + dotR, topY, dotR, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `600 ${Math.min(26, 8.8 / zoom).toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillStyle = t.inkMuted;
      ctx.textBaseline = "middle";
      const nameStart = card.bounds.x + padX + dotR * 2.8;
      ctx.fillText(
        truncateToWidth(ctx, shortModuleName(card.name), Math.max(24, nameRightLimit - nameStart)),
        nameStart,
        topY,
      );

      const firstSym = ce ? Object.values(ce.symbols)[0] : undefined;
      const valStr = cMuted ? "MUTED" : firstSym ? compactValueText(firstSym.formatted).split("±")[0].trim() : "";
      const worst = failingGates[0];
      const marginStr =
        !cMuted && cFail && worst?.marginPct !== undefined && worst.marginPct !== null
          ? `${worst.marginPct.toFixed(0)}%`
          : "";

      ctx.font = `600 ${Math.min(30, 10 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      if (marginStr) {
        const mw = ctx.measureText(marginStr).width;
        ctx.fillStyle = t.failFg;
        ctx.fillText(marginStr, card.bounds.x + card.bounds.width - padX - mw, botY);
        if (valStr) {
          ctx.fillStyle = t.ink;
          ctx.fillText(truncateToWidth(ctx, valStr, card.bounds.width - padX * 2 - mw - 12), card.bounds.x + padX, botY);
        }
      } else if (valStr) {
        ctx.fillStyle = cMuted ? t.inkSubtle : t.ink;
        ctx.fillText(truncateToWidth(ctx, valStr, card.bounds.width - padX * 2), card.bounds.x + padX, botY);
      }

      // Mini-card hit region (so clicking selects & illuminates upstream sensitivity; Alt+Hold pokes N-1)
      opts.hitRegions.push({
        kind: "title",
        cardId: cid,
        subsystemTag: hull.tag,
        rect: { x: card.bounds.x, y: card.bounds.y, width: card.bounds.width, height: ch },
      });
      ctx.restore();
    }
  }
  ctx.restore();
}

export function drawSubsystemFlowBundles(
  ctx: CanvasRenderingContext2D,
  doc: Document,
  hulls: SubsystemHull[],
  hullByTag: Map<string, SubsystemHull>,
  linkEvalMap: Map<string, LinkEval>,
  theme: ThemePalette,
  zoom: number,
  opts?: {
    hoveredSubsystemTag: string | null;
    hoveredBundleKey: string | null;
    selectedBundleLinkIds: string[] | null;
    previewMutedCards?: Set<string> | null;
    hitRegions: HitRegion[];
  },
): void {
  type Side = "left" | "right" | "top" | "bottom";
  interface Bundle {
    key: string; fromTag: string; toTag: string; linkIds: string[]; count: number; hasError: boolean;
    allMuted: boolean; sampleLabel: string | null;
    unitSums: Map<string, { sum: number; count: number }>;
    fromSide: Side; toSide: Side; crossesOther: boolean;
  }

  const bundlesMap = new Map<string, Bundle>();
  for (const link of Object.values(doc.links)) {
    const fc = doc.cards[link.from.cardId];
    const tc = doc.cards[link.to.cardId];
    const ft = fc?.tags[0];
    const tt = tc?.tags[0];
    if (!ft || !tt || ft === tt || !hullByTag.has(ft) || !hullByTag.has(tt)) continue;
    const key = `${ft}->${tt}`;
    let entry = bundlesMap.get(key);
    if (!entry) {
      const fh = hullByTag.get(ft)!, th = hullByTag.get(tt)!;
      const fx = fh.rect.x + fh.rect.width / 2, fy = fh.rect.y + fh.rect.height / 2;
      const tx = th.rect.x + th.rect.width / 2, ty = th.rect.y + th.rect.height / 2;
      const dx = tx - fx, dy = ty - fy;
      const crossesOther = hulls.some(
        (h) =>
          h.tag !== ft && h.tag !== tt &&
          segmentIntersectsRect(fx, fy, tx, ty, h.rect.x - 16, h.rect.y - 16, h.rect.width + 32, h.rect.height + 32),
      );
      const fromSide: Side = crossesOther ? "top" : Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : (dy >= 0 ? "bottom" : "top");
      const toSide: Side = crossesOther ? "top" : Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : (dy >= 0 ? "top" : "bottom");
      entry = {
        key, fromTag: ft, toTag: tt, linkIds: [], count: 0, hasError: false, allMuted: true,
        sampleLabel: null, unitSums: new Map(), fromSide, toSide, crossesOther,
      };
      bundlesMap.set(key, entry);
    }
    entry.linkIds.push(link.id);
    entry.count++;
    const linkInactive =
      link.muted ||
      Boolean(fc?.muted) ||
      Boolean(tc?.muted) ||
      Boolean(opts?.previewMutedCards?.has(link.from.cardId)) ||
      Boolean(opts?.previewMutedCards?.has(link.to.cardId));
    if (!linkInactive) entry.allMuted = false;
    const le = linkEvalMap.get(link.id);
    if (!linkInactive && (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle")) {
      entry.hasError = true;
    }
    if (!linkInactive && le?.formatted && le.formatted !== "—") {
      const parsed = parseAnyQuantity(le.formatted);
      if (parsed && parsed.baseUnit) {
        const cur = entry.unitSums.get(parsed.baseUnit) ?? { sum: 0, count: 0 };
        cur.sum += parsed.value;
        cur.count++;
        entry.unitSums.set(parsed.baseUnit, cur);
      }
      if (!entry.sampleLabel) entry.sampleLabel = compactValueText(le.formatted).split("±")[0].trim();
    }
  }

  const bundles = Array.from(bundlesMap.values());
  const portOrder = new Map<string, Bundle[]>();
  const reg = (tag: string, side: string, b: Bundle) => {
    const k = `${tag}:${side}`;
    const arr = portOrder.get(k) ?? [];
    arr.push(b);
    portOrder.set(k, arr);
  };
  for (const b of bundles) { reg(b.fromTag, b.fromSide, b); reg(b.toTag, b.toSide, b); }
  for (const [k, arr] of portOrder.entries()) {
    const [tag, side] = k.split(":");
    const isVert = side === "left" || side === "right";
    arr.sort((a, b) => {
      const oA = hullByTag.get(a.fromTag === tag ? a.toTag : a.fromTag)!;
      const oB = hullByTag.get(b.fromTag === tag ? b.toTag : b.fromTag)!;
      return (isVert ? oA.rect.y + oA.rect.height / 2 : oA.rect.x + oA.rect.width / 2) -
             (isVert ? oB.rect.y + oB.rect.height / 2 : oB.rect.x + oB.rect.width / 2);
    });
  }

  const portPt = (tag: string, side: Side, b: Bundle): Point2D => {
    const r = hullByTag.get(tag)!.rect;
    const list = portOrder.get(`${tag}:${side}`) ?? [b];
    const frac = list.length === 1 ? 0.5 : 0.22 + (Math.max(0, list.indexOf(b)) / (list.length - 1)) * 0.56;
    if (side === "right") return { x: r.x + r.width, y: r.y + r.height * frac };
    if (side === "left") return { x: r.x, y: r.y + r.height * frac };
    if (side === "top") return { x: r.x + r.width * frac, y: r.y };
    return { x: r.x + r.width * frac, y: r.y + r.height };
  };

  const globalMinY = Math.min(...hulls.map((h) => h.rect.y));
  const placedPills: Array<{
    x: number; y: number; text: string; key: string; linkIds: string[];
    isHighlighted: boolean; stroke: string; allMuted: boolean;
  }> = [];
  let topCorridorLane = 0, gutterLane = 0;
  const hoverSub = opts?.hoveredSubsystemTag ?? null;
  const hoverKey = opts?.hoveredBundleKey ?? null;
  const selLinks = new Set(opts?.selectedBundleLinkIds ?? []);

  for (const b of bundles) {
    const start = portPt(b.fromTag, b.fromSide, b);
    const end = portPt(b.toTag, b.toSide, b);
    const isSelected = b.linkIds.some((id) => selLinks.has(id));
    const isHovered = hoverKey === b.key;
    const isUpstreamOfHover = hoverSub !== null && b.toTag === hoverSub;
    const isDownstreamOfHover = hoverSub !== null && b.fromTag === hoverSub;
    const isDimmed = (hoverSub !== null && !isUpstreamOfHover && !isDownstreamOfHover) || (hoverKey !== null && !isHovered);

    const stroke = b.hasError
      ? theme.failFg
      : isSelected || isHovered || isDownstreamOfHover
        ? theme.accent
        : isUpstreamOfHover
          ? theme.amberFg
          : theme.linkDefault;

    let pts: Point2D[], labelPt: Point2D;
    if (b.crossesOther) {
      const cy = globalMinY - 46 / zoom - topCorridorLane++ * (28 / zoom);
      pts = [start, { x: start.x, y: cy }, { x: end.x, y: cy }, end];
      labelPt = { x: (start.x + end.x) * 0.5, y: cy };
    } else if (b.fromSide === "right" || b.fromSide === "left") {
      const busX = (start.x + end.x) * 0.5 + ((gutterLane++ % 3) - 1) * 36;
      pts = [start, { x: busX, y: start.y }, { x: busX, y: end.y }, end];
      labelPt = { x: busX, y: (start.y + end.y) * 0.5 };
    } else {
      const busY = (start.y + end.y) * 0.5;
      pts = [start, { x: start.x, y: busY }, { x: end.x, y: busY }, end];
      labelPt = { x: (start.x + end.x) * 0.5, y: busY };
    }

    ctx.save();
    ctx.strokeStyle = stroke;
    const hi = isSelected || isHovered || isUpstreamOfHover || isDownstreamOfHover;
    ctx.lineWidth = (hi ? 2.6 : Math.min(2.2, 1.35 + b.count * 0.2)) / zoom;
    ctx.globalAlpha = b.allMuted ? 0.28 : isDimmed ? 0.16 : hi ? 0.96 : 0.78;
    if (b.allMuted) ctx.setLineDash([6 / zoom, 5 / zoom]);
    drawRoundedPolyline(ctx, pts, 14 / zoom);
    ctx.stroke();
    ctx.setLineDash([]);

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

    let text: string;
    if (b.allMuted) {
      text = "0";
    } else if (b.unitSums.size === 1) {
      const [[unit, agg]] = Array.from(b.unitSums.entries());
      text = formatScaledUnit(agg.sum, unit);
    } else if (b.count === 1 && b.sampleLabel) {
      text = b.sampleLabel;
    } else if (b.unitSums.size > 1) {
      const top = Array.from(b.unitSums.entries()).sort((a, c) => c[1].count - a[1].count)[0];
      text = `${formatScaledUnit(top[1].sum, top[0])} · ${b.count}`;
    } else {
      text = `${b.count} flows`;
    }
    placedPills.push({
      x: labelPt.x, y: labelPt.y, text, key: b.key, linkIds: b.linkIds,
      isHighlighted: hi, stroke, allMuted: b.allMuted,
    });
  }

  const minSepY = 24 / zoom;
  placedPills.sort((a, b) => a.y - b.y);
  for (let i = 1; i < placedPills.length; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(placedPills[i].x - placedPills[j].x) < 70 / zoom && Math.abs(placedPills[i].y - placedPills[j].y) < minSepY) {
        placedPills[i].y = placedPills[j].y + minSepY;
      }
    }
  }

  for (const pill of placedPills) {
    ctx.save();
    ctx.font = `600 ${(9.5 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const pw = ctx.measureText(pill.text).width + 12 / zoom;
    const ph = 17 / zoom;
    const px = pill.x - pw / 2;
    const py = pill.y - ph / 2;
    roundRect(ctx, px, py, pw, ph, 8.5 / zoom);
    ctx.fillStyle = theme.linkPillBg;
    ctx.globalAlpha = pill.allMuted ? 0.5 : 1;
    ctx.fill();
    if (pill.isHighlighted) {
      ctx.strokeStyle = pill.stroke;
      ctx.lineWidth = 1.2 / zoom;
      ctx.stroke();
    }
    ctx.fillStyle = pill.isHighlighted ? theme.ink : theme.inkSecondary;
    ctx.textBaseline = "middle";
    ctx.fillText(pill.text, px + 6 / zoom, pill.y + 0.5 / zoom);
    opts?.hitRegions.push({
      kind: "bundle",
      cardId: pill.linkIds[0] ?? "",
      bundleKey: pill.key,
      linkIds: pill.linkIds,
      rect: { x: px - 6 / zoom, y: py - 6 / zoom, width: pw + 12 / zoom, height: ph + 12 / zoom },
    });
    ctx.restore();
  }
}

function drawWrappedTitle(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): void {
  if (ctx.measureText(text).width <= maxW) { ctx.fillText(text, x, y); return; }
  const words = text.split(" ");
  let line1 = "", idx = 0;
  while (idx < words.length) {
    const next = line1 ? `${line1} ${words[idx]}` : words[idx];
    if (ctx.measureText(next).width <= maxW) { line1 = next; idx++; } else break;
  }
  if (!line1) { ctx.fillText(truncateToWidth(ctx, text, maxW), x, y); return; }
  ctx.fillText(line1, x, y);
  const rest = words.slice(idx).join(" ");
  if (rest) ctx.fillText(truncateToWidth(ctx, rest, maxW), x, y + lineH);
}

export function drawCardSemanticPlate(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  h: number,
  opts: {
    theme: ThemePalette; zoom: number; isSelected: boolean;
    isUpstream: boolean; isDownstream: boolean; hitRegions: HitRegion[];
  },
): void {
  const { theme: t, zoom } = opts;
  const { x, y, width: w } = card.bounds;
  const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [];
  const hasFail = failingGates.length > 0;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;

  ctx.save();
  roundRect(ctx, x, y, w, h, 9);
  ctx.fillStyle = t.cardBg;
  ctx.fill();

  const border = opts.isSelected ? t.cardSelectedBorder : hasFail ? t.failFg : opts.isUpstream ? t.amberFg : opts.isDownstream ? t.accent : t.cardBorder;
  const lw = (opts.isSelected ? 1.8 : hasFail ? 1.2 : opts.isUpstream || opts.isDownstream ? 1.3 : 1.0) / zoom;
  const bAlpha = opts.isSelected ? 1 : hasFail ? 0.45 : opts.isUpstream || opts.isDownstream ? 0.65 : 1;
  ctx.save();
  ctx.globalAlpha *= bAlpha;
  roundRect(ctx, x, y, w, h, 9);
  ctx.strokeStyle = border;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();

  const padX = 14, padY = 14;
  let titleMaxW = w - padX * 2;
  if (hasFail || hasPass) {
    const worst = failingGates[0];
    const gText = hasFail
      ? worst?.marginPct !== undefined && worst.marginPct !== null ? `✕ ${worst.marginPct.toFixed(0)}%` : `✕ ${failingGates.length}`
      : "✓";
    ctx.font = `700 ${Math.min(18, 9.5 / zoom).toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    const gw = ctx.measureText(gText).width + 10 / zoom;
    const gh = 18 / zoom;
    const bx = x + w - padX - gw;
    roundRect(ctx, bx, y + padY, gw, gh, 4.5 / zoom);
    ctx.fillStyle = hasFail ? t.failBg : t.passBg;
    ctx.fill();
    ctx.fillStyle = hasFail ? t.failFg : t.passFg;
    ctx.textBaseline = "middle";
    ctx.fillText(gText, bx + 5 / zoom, y + padY + gh / 2 + 0.5 / zoom);
    titleMaxW = Math.max(80, bx - (x + padX) - 8);
  }

  const titlePx = Math.min(20, 11.5 / zoom);
  ctx.font = `600 ${titlePx.toFixed(1)}px "Inter", -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillStyle = t.inkSecondary;
  ctx.textBaseline = "top";
  drawWrappedTitle(ctx, card.name, x + padX, y + padY, titleMaxW, titlePx * 1.24);

  const firstSym = ce ? Object.entries(ce.symbols)[0] : undefined;
  if (firstSym) {
    const [symKey, symVal] = firstSym;
    const nominalOnly = compactValueText(symVal.formatted).split("±")[0].trim();
    const symPx = Math.min(16, 9.5 / zoom);
    const valPx = Math.min(28, 15.5 / zoom);
    const baseY = y + h - 16;

    ctx.textBaseline = "bottom";
    ctx.fillStyle = t.inkMuted;
    drawFormattedMath(ctx, symKey, x + padX, baseY - valPx * 1.15, w - padX * 2, `500 ${symPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`);

    ctx.font = `600 ${valPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = t.ink;
    ctx.fillText(truncateToWidth(ctx, nominalOnly, w - padX * 2), x + padX, baseY);
  }

  opts.hitRegions.push({ kind: "title", cardId: card.id, rect: { x, y, width: w, height: h } });
  ctx.restore();
}
