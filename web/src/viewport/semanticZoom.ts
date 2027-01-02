import type { Card, CardEval, Document, EvaluatedSnapshot, LinkEval, Point2D, Rect, SymbolEval } from "../engine/generated/index.ts";
import { activeTabOf, ERR_LINK_STATUS } from "../state.ts";
import { compactValueText, drawFormattedMath, formatScaledUnit, parseAnyQuantity, parseAssignSym, parseScrubLiteral, shortModuleName, splitInlineComment } from "./mathFormat.ts";
import type { CardPlotData } from "./overlays.ts";
import type { HitRegion } from "./renderer.ts";
import { MONO_FAMILY, SANS_FAMILY, drawPill, drawTextPill, roundRect, truncateToWidth, type ThemePalette } from "./theme.ts";

export interface SubsystemHull { tag: string; label: string; cardIds: string[]; rect: Rect; passing: number; failing: number; }

export const FONT_SANS_FN = (w: number, sz: number) => `${w} ${sz.toFixed(1)}px ${SANS_FAMILY}`, FONT_MONO_FN = (w: number, sz: number) => `${w} ${sz.toFixed(1)}px ${MONO_FAMILY}`;
const sansFont = FONT_SANS_FN, monoFont = FONT_MONO_FN;

export function drawArrowhead(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, len: number, spread = 0.42): void {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * Math.cos(angle - spread), y - len * Math.sin(angle - spread)); ctx.lineTo(x - len * Math.cos(angle + spread), y - len * Math.sin(angle + spread)); ctx.closePath(); ctx.fill();
}

export function segmentIntersectsRect(x1: number, y1: number, x2: number, y2: number, rx: number, ry: number, rw: number, rh: number): boolean {
  let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - rx], [dx, rx + rw - x1], [-dy, y1 - ry], [dy, ry + rh - y1]]) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return false; }
    else { const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } }
  }
  return t0 <= t1;
}

export function drawRoundedPolyline(ctx: CanvasRenderingContext2D, pts: Point2D[], radius: number): void {
  if (pts.length < 2) return;
  ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1], curr = pts[i], next = pts[i + 1];
    ctx.arcTo(curr.x, curr.y, next.x, next.y, Math.min(radius, Math.hypot(curr.x - prev.x, curr.y - prev.y) * 0.45, Math.hypot(next.x - curr.x, next.y - curr.y) * 0.45));
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
}

export function computeSubsystemHulls(doc: Document, snap: EvaluatedSnapshot, cardPlots: Map<string, CardPlotData>, heightOf: (card: Card, ce: CardEval | undefined, hasPlot: boolean) => number): SubsystemHull[] {
  const byTag = new Map<string, Card[]>();
  for (const card of Object.values(doc.cards)) if (card.tags[0] && !card.muted && snap.cards[card.id]?.status.state !== "muted") (byTag.get(card.tags[0]) ?? byTag.set(card.tags[0], []).get(card.tags[0])!).push(card);
  const hulls: SubsystemHull[] = [];
  for (const [tag, cards] of byTag.entries()) {
    if (cards.length < 2) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, passing = 0, failing = 0;
    for (const c of cards) {
      const ch = heightOf(c, snap.cards[c.id], cardPlots.has(c.id));
      minX = Math.min(minX, c.bounds.x); minY = Math.min(minY, c.bounds.y); maxX = Math.max(maxX, c.bounds.x + c.bounds.width); maxY = Math.max(maxY, c.bounds.y + ch);
      for (const g of snap.cards[c.id]?.gates ?? []) if (g.pass) passing++; else failing++;
    }
    hulls.push({ tag, label: tag.toUpperCase(), cardIds: cards.map((c) => c.id), passing, failing, rect: { x: minX - 28, y: minY - 26, width: maxX - minX + 56, height: maxY - minY + 52 } });
  }
  return hulls;
}

export function pickPrimarySymbol(card: Card, ce: CardEval | undefined): [string, SymbolEval] | undefined {
  if (!ce) return undefined;
  const entries = Object.entries(ce.symbols); if (!entries.length) return undefined;
  const bound = new Set(ce.boundSymbols), own = entries.filter(([k]) => !bound.has(k)), pool = own.length ? own : entries, poolMap = new Map(pool);
  for (const g of [...ce.gates.filter((x) => !x.pass), ...ce.gates.filter((x) => x.pass)]) {
    for (const m of splitInlineComment(g.raw)[0].matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) { const se = poolMap.get(m[1]); if (se) return [m[1], se]; }
  }
  const tab = activeTabOf(card, ce); let derived: [string, SymbolEval] | undefined;
  for (const line of tab?.lines ?? []) { const sym = parseAssignSym(line); if (sym && poolMap.has(sym) && !parseScrubLiteral(line)) derived = [sym, poolMap.get(sym)!]; }
  return derived ?? pool[0];
}

function computeHullBudgetSummary(hull: SubsystemHull, doc: Document, snap: EvaluatedSnapshot): string {
  const rollupByUnit = new Map<string, number>(), peakByUnit = new Map<string, number>();
  for (const cid of hull.cardIds) {
    const ce = snap.cards[cid], card = doc.cards[cid];
    if (!ce || card?.muted || ce.status.state === "muted") continue;
    for (const [sym, ev] of Object.entries(ce.symbols)) {
      const parsed = parseAnyQuantity(ev.formatted);
      if (!parsed?.baseUnit) continue;
      if (card?.model?.symbols[sym]?.rollup === "sum") rollupByUnit.set(parsed.baseUnit, (rollupByUnit.get(parsed.baseUnit) ?? 0) + parsed.value);
      else peakByUnit.set(parsed.baseUnit, Math.max(peakByUnit.get(parsed.baseUnit) ?? 0, parsed.value));
    }
  }
  const parts: string[] = [];
  for (const [u, v] of peakByUnit) if (!rollupByUnit.has(u) && v > 0) { parts.push(formatScaledUnit(v, u)); break; }
  for (const [u, v] of rollupByUnit) if (v > 0) { parts.push(formatScaledUnit(v, u)); if (parts.length >= 2) break; }
  return parts.join(" · ");
}

export function drawSubsystemHull(
  ctx: CanvasRenderingContext2D, hull: SubsystemHull, doc: Document, snap: EvaluatedSnapshot,
  cardPlots: Map<string, CardPlotData>,
  heightOf: (card: Card, ce: CardEval | undefined, hasPlot: boolean) => number,
  opts: {
    theme: ThemePalette; zoom: number; lod: 0 | 1 | 2; dimmed: boolean;
    isSelected?: boolean; isHovered?: boolean;
    selectedCardIds?: Set<string>; upstreamSet?: Set<string>; downstreamSet?: Set<string>;
    gateFlipRipples?: Map<string, { startMs: number; pass: boolean }>;
    shadowPrices?: Map<string, number> | null; previewMutedCards?: Set<string> | null; hitRegions: HitRegion[];
  },
): void {
  const { theme: t, zoom, lod } = opts, r = hull.rect, hasFail = hull.failing > 0;
  const isCardMuted = (id: string) => Boolean(doc.cards[id]?.muted || opts.previewMutedCards?.has(id) || snap.cards[id]?.status.state === "muted");
  const allMuted = hull.cardIds.length > 0 && hull.cardIds.every(isCardMuted);

  ctx.save();
  if (opts.dimmed) ctx.globalAlpha = 0.24; else if (allMuted) ctx.globalAlpha = 0.44;
  roundRect(ctx, r.x, r.y, r.width, r.height, Math.min(34, 12 / zoom));
  ctx.fillStyle = t.cardBg; ctx.globalAlpha *= lod === 2 ? 0.36 : lod === 1 ? 0.2 : 0.11; ctx.fill();
  ctx.globalAlpha = opts.dimmed ? 0.24 : allMuted ? 0.55 : 1;
  ctx.strokeStyle = opts.isSelected ? t.cardSelectedBorder : opts.isHovered && lod === 2 ? t.accent : lod === 2 ? t.cardBorder : t.divider;
  ctx.lineWidth = (opts.isSelected ? 2.0 : lod === 2 ? 1.2 : 1.0) / zoom;
  if (lod === 0 || allMuted) ctx.setLineDash([6 / zoom, 5 / zoom]);
  ctx.stroke(); ctx.setLineDash([]);

  const headerY = r.y - 16 / zoom, headerX = r.x + 6 / zoom, labelStr = `${hull.label}  ·  ${hull.cardIds.length}`;
  ctx.font = sansFont(600, (lod === 2 ? 13 : 11.5) / zoom); ctx.letterSpacing = "0.8px";
  ctx.fillStyle = lod === 2 ? t.ink : t.inkMuted; ctx.textBaseline = "middle";
  const labelW = ctx.measureText(labelStr).width;
  ctx.fillText(labelStr, headerX, headerY); ctx.letterSpacing = "0px";

  let rightLimitX = r.x + r.width - 4 / zoom;
  const drawHullBadge = (text: string, bg: string, fg: string) => {
    ctx.font = monoFont(600, 10 / zoom);
    const bw = ctx.measureText(text).width + 12 / zoom, bh = 18 / zoom, bx = rightLimitX - bw;
    drawTextPill(ctx, bx, headerY - bh / 2, bw, bh, 4.5 / zoom, bg, fg, text, bx + 6 / zoom, headerY + 0.5 / zoom);
    rightLimitX = bx - 8 / zoom;
  };
  if (allMuted) drawHullBadge("SHED", t.badgeNeutralBg, t.badgeNeutralFg);
  else if (lod >= 1 && hull.passing + hull.failing > 0) drawHullBadge(hasFail ? `✕ ${hull.failing} FAIL` : `✓ ${hull.passing} PASS`, hasFail ? t.failBg : t.passBg, hasFail ? t.failFg : t.passFg);

  opts.hitRegions.push({ kind: "subsystemHeader", cardId: hull.cardIds[0], subsystemTag: hull.tag, rect: { x: r.x, y: r.y - 30 / zoom, width: r.width, height: 30 / zoom } });
  if (lod === 2) opts.hitRegions.push({ kind: "subsystem", cardId: hull.cardIds[0], subsystemTag: hull.tag, rect: r });

  if (lod === 2) {
    const budget = computeHullBudgetSummary(hull, doc, snap);
    if (budget && !allMuted && rightLimitX - (headerX + labelW + 10 / zoom) > 36 / zoom) {
      ctx.font = monoFont(500, 10 / zoom); ctx.fillStyle = t.inkMuted;
      ctx.fillText(truncateToWidth(ctx, budget, rightLimitX - (headerX + labelW + 10 / zoom)), headerX + labelW + 10 / zoom, headerY + 0.5 / zoom);
    }
    const nowMs = performance.now();
    for (const cid of hull.cardIds) {
      const card = doc.cards[cid]; if (!card) continue;
      const ce = snap.cards[cid], { x: cx, y: cy, width: cw } = card.bounds, ch = heightOf(card, ce, cardPlots.has(cid));
      const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [], cFail = failingGates.length > 0, cPass = ce && ce.gates.length > 0 && !cFail;
      const cMuted = isCardMuted(cid), cSelected = opts.selectedCardIds?.has(cid) ?? false;
      const cUp = opts.upstreamSet?.has(cid) ?? false, cDown = opts.downstreamSet?.has(cid) ?? false, shadowPct = opts.shadowPrices?.get(cid);
      const isEmph = cSelected || shadowPct !== undefined || cUp || cDown;

      ctx.save(); if (cMuted) ctx.globalAlpha *= 0.45;
      roundRect(ctx, cx, cy, cw, ch, 12); ctx.fillStyle = cFail ? t.failRowWash : t.cardBg; ctx.fill();
      ctx.strokeStyle = cSelected ? t.cardSelectedBorder : shadowPct !== undefined || cUp ? t.amberFg : cDown ? t.accent : cFail ? t.failFg : t.cardBorder;
      ctx.globalAlpha *= isEmph ? 1 : cFail ? 0.55 : 0.78; ctx.lineWidth = (cSelected ? 2.0 : isEmph || cFail ? 1.5 : 1.0) / zoom; ctx.stroke();
      ctx.globalAlpha = opts.dimmed ? 0.24 : cMuted ? 0.45 : 1;

      let nameRightLimit = cx + cw - 14;
      if (shadowPct !== undefined && shadowPct >= 5 && !cMuted) {
        const spText = `${shadowPct.toFixed(0)}%`; ctx.font = monoFont(600, Math.min(22, 8.2 / zoom));
        const sw = ctx.measureText(spText).width + 8 / zoom, sh = 14 / zoom, sx = cx + cw - 10 - sw, sy = cy + 10;
        drawTextPill(ctx, sx, sy, sw, sh, 3.5 / zoom, t.amberBg, t.amberFg, spText, sx + 4 / zoom, sy + sh / 2 + 0.5 / zoom);
        nameRightLimit = sx - 6;
      }
      const ripple = opts.gateFlipRipples?.get(cid);
      if (ripple) {
        const p = Math.min(1, (nowMs - ripple.startMs) / 260);
        if (p < 1) {
          const ex = (p * 16) / zoom; ctx.save(); ctx.globalAlpha = (1 - p) * 0.75;
          roundRect(ctx, cx - ex, cy - ex, cw + ex * 2, ch + ex * 2, 12 + ex);
          ctx.strokeStyle = ripple.pass ? t.passFg : t.failFg; ctx.lineWidth = ((1 - p) * 3.5 + 1) / zoom; ctx.stroke(); ctx.restore();
        }
      }

      const padX = 14, topY = cy + ch * 0.32, botY = cy + ch * 0.7, dotR = 3.0 / zoom;
      ctx.fillStyle = cMuted ? t.inkSubtle : cFail ? t.failFg : cPass ? t.passFg : t.inkSubtle;
      ctx.beginPath(); ctx.arc(cx + padX + dotR, topY, dotR, 0, Math.PI * 2); ctx.fill();
      ctx.font = sansFont(600, Math.min(26, 8.8 / zoom)); ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle";
      ctx.fillText(truncateToWidth(ctx, shortModuleName(card.name), Math.max(24, nameRightLimit - (cx + padX + dotR * 2.8))), cx + padX + dotR * 2.8, topY);

      const primary = pickPrimarySymbol(card, ce);
      const valStr = cMuted ? "MUTED" : primary ? compactValueText(primary[1].formatted).split("±")[0].trim() : "";
      const marginStr = !cMuted && cFail && failingGates[0]?.marginPct != null ? `${failingGates[0].marginPct.toFixed(0)}%` : "";
      ctx.font = monoFont(600, Math.min(30, 10 / zoom));
      if (marginStr) {
        const mw = ctx.measureText(marginStr).width;
        ctx.fillStyle = t.failFg; ctx.fillText(marginStr, cx + cw - padX - mw, botY);
        if (valStr) { ctx.fillStyle = t.ink; ctx.fillText(truncateToWidth(ctx, valStr, cw - padX * 2 - mw - 12), cx + padX, botY); }
      } else if (valStr) {
        ctx.fillStyle = cMuted ? t.inkSubtle : t.ink; ctx.fillText(truncateToWidth(ctx, valStr, cw - padX * 2), cx + padX, botY);
      }
      opts.hitRegions.push({ kind: "title", cardId: cid, subsystemTag: hull.tag, rect: { x: cx, y: cy, width: cw, height: ch } });
      ctx.restore();
    }
  }
  ctx.restore();
}

export function drawSubsystemFlowBundles(
  ctx: CanvasRenderingContext2D, doc: Document, hulls: SubsystemHull[],
  hullByTag: Map<string, SubsystemHull>, linkEvalMap: Map<string, LinkEval>, theme: ThemePalette, zoom: number,
  opts?: { hoveredSubsystemTag: string | null; hoveredBundleKey: string | null; selectedBundleLinkIds: string[] | null; previewMutedCards?: Set<string> | null; hitRegions: HitRegion[] },
): void {
  type Side = "left" | "right" | "top" | "bottom";
  interface Bundle { key: string; fromTag: string; toTag: string; linkIds: string[]; count: number; hasError: boolean; allMuted: boolean; sampleLabel: string | null; unitSums: Map<string, { sum: number; count: number }>; fromSide: Side; toSide: Side; crossesOther: boolean; }

  const bundlesMap = new Map<string, Bundle>();
  for (const link of Object.values(doc.links)) {
    const fc = doc.cards[link.from.cardId], tc = doc.cards[link.to.cardId], ft = fc?.tags[0], tt = tc?.tags[0];
    if (!ft || !tt || ft === tt || !hullByTag.has(ft) || !hullByTag.has(tt)) continue;
    const key = `${ft}->${tt}`;
    let entry = bundlesMap.get(key);
    if (!entry) {
      const fh = hullByTag.get(ft)!.rect, th = hullByTag.get(tt)!.rect;
      const fx = fh.x + fh.width / 2, fy = fh.y + fh.height / 2, tx = th.x + th.width / 2, ty = th.y + th.height / 2;
      const dx = tx - fx, dy = ty - fy, crossesOther = hulls.some((h) => h.tag !== ft && h.tag !== tt && segmentIntersectsRect(fx, fy, tx, ty, h.rect.x - 16, h.rect.y - 16, h.rect.width + 32, h.rect.height + 32));
      const horiz = Math.abs(dx) >= Math.abs(dy);
      entry = {
        key, fromTag: ft, toTag: tt, linkIds: [], count: 0, hasError: false, allMuted: true, sampleLabel: null, unitSums: new Map(), crossesOther,
        fromSide: crossesOther ? "top" : horiz ? (dx >= 0 ? "right" : "left") : (dy >= 0 ? "bottom" : "top"),
        toSide: crossesOther ? "top" : horiz ? (dx >= 0 ? "left" : "right") : (dy >= 0 ? "top" : "bottom"),
      };
      bundlesMap.set(key, entry);
    }
    entry.linkIds.push(link.id); entry.count++;
    if (link.muted || fc?.muted || tc?.muted || opts?.previewMutedCards?.has(link.from.cardId) || opts?.previewMutedCards?.has(link.to.cardId)) continue;
    entry.allMuted = false;
    const le = linkEvalMap.get(link.id);
    if (le && ERR_LINK_STATUS.has(le.status)) entry.hasError = true;
    if (le?.formatted && le.formatted !== "—") {
      const parsed = parseAnyQuantity(le.formatted);
      if (parsed?.baseUnit) { const cur = entry.unitSums.get(parsed.baseUnit) ?? { sum: 0, count: 0 }; cur.sum += parsed.value; cur.count++; entry.unitSums.set(parsed.baseUnit, cur); }
      if (!entry.sampleLabel) entry.sampleLabel = compactValueText(le.formatted).split("±")[0].trim();
    }
  }

  const bundles = [...bundlesMap.values()], portOrder = new Map<string, Bundle[]>();
  const reg = (tag: string, side: Side, b: Bundle) => { const k = `${tag}:${side}`; (portOrder.get(k) ?? portOrder.set(k, []).get(k)!).push(b); };
  for (const b of bundles) { reg(b.fromTag, b.fromSide, b); reg(b.toTag, b.toSide, b); }
  for (const [k, arr] of portOrder) {
    const [tag, side] = k.split(":"), isVert = side === "left" || side === "right";
    const centerOf = (b: Bundle) => { const r = hullByTag.get(b.fromTag === tag ? b.toTag : b.fromTag)!.rect; return isVert ? r.y + r.height / 2 : r.x + r.width / 2; };
    arr.sort((a, b) => centerOf(a) - centerOf(b));
  }
  const portPt = (tag: string, side: Side, b: Bundle): Point2D => {
    const r = hullByTag.get(tag)!.rect, list = portOrder.get(`${tag}:${side}`) ?? [b];
    const frac = list.length === 1 ? 0.5 : 0.22 + (Math.max(0, list.indexOf(b)) / (list.length - 1)) * 0.56;
    return side === "right" ? { x: r.x + r.width, y: r.y + r.height * frac } : side === "left" ? { x: r.x, y: r.y + r.height * frac }
      : side === "top" ? { x: r.x + r.width * frac, y: r.y } : { x: r.x + r.width * frac, y: r.y + r.height };
  };

  const globalMinY = Math.min(...hulls.map((h) => h.rect.y)), selLinks = new Set(opts?.selectedBundleLinkIds ?? []);
  const hoverSub = opts?.hoveredSubsystemTag ?? null, hoverKey = opts?.hoveredBundleKey ?? null;
  const placedPills: Array<{ x: number; y: number; text: string; key: string; linkIds: string[]; isHighlighted: boolean; stroke: string; allMuted: boolean }> = [];
  let topCorridorLane = 0, gutterLane = 0;

  for (const b of bundles) {
    const start = portPt(b.fromTag, b.fromSide, b), end = portPt(b.toTag, b.toSide, b);
    const isSelected = b.linkIds.some((id) => selLinks.has(id)), isHovered = hoverKey === b.key;
    const isUp = hoverSub !== null && b.toTag === hoverSub, isDown = hoverSub !== null && b.fromTag === hoverSub;
    const isDimmed = (hoverSub !== null && !isUp && !isDown) || (hoverKey !== null && !isHovered), hi = isSelected || isHovered || isUp || isDown;
    const stroke = b.hasError ? theme.failFg : isSelected || isHovered || isDown ? theme.accent : isUp ? theme.amberFg : theme.linkDefault;

    let pts: Point2D[], labelPt: Point2D;
    if (b.crossesOther) { const cy = globalMinY - 46 / zoom - topCorridorLane++ * (28 / zoom); pts = [start, { x: start.x, y: cy }, { x: end.x, y: cy }, end]; labelPt = { x: (start.x + end.x) * 0.5, y: cy }; }
    else if (b.fromSide === "right" || b.fromSide === "left") { const busX = (start.x + end.x) * 0.5 + ((gutterLane++ % 3) - 1) * 36; pts = [start, { x: busX, y: start.y }, { x: busX, y: end.y }, end]; labelPt = { x: busX, y: (start.y + end.y) * 0.5 }; }
    else { const busY = (start.y + end.y) * 0.5; pts = [start, { x: start.x, y: busY }, { x: end.x, y: busY }, end]; labelPt = { x: (start.x + end.x) * 0.5, y: busY }; }

    ctx.save(); ctx.strokeStyle = stroke; ctx.lineWidth = (hi ? 2.6 : Math.min(2.2, 1.35 + b.count * 0.2)) / zoom;
    ctx.globalAlpha = b.allMuted ? 0.28 : isDimmed ? 0.16 : hi ? 0.96 : 0.78;
    if (b.allMuted) ctx.setLineDash([6 / zoom, 5 / zoom]);
    drawRoundedPolyline(ctx, pts, 14 / zoom); ctx.stroke(); ctx.setLineDash([]);
    const prev = pts[pts.length - 2]; ctx.fillStyle = stroke;
    drawArrowhead(ctx, end.x, end.y, Math.atan2(end.y - prev.y, end.x - prev.x), 7 / zoom); ctx.restore();

    let text: string;
    if (b.allMuted) text = "0";
    else if (b.unitSums.size === 1) { const [[unit, agg]] = [...b.unitSums]; text = formatScaledUnit(agg.sum, unit); }
    else if (b.count === 1 && b.sampleLabel) text = b.sampleLabel;
    else if (b.unitSums.size > 1) { const top = [...b.unitSums].sort((a, c) => c[1].count - a[1].count)[0]; text = `${formatScaledUnit(top[1].sum, top[0])} · ${b.count}`; }
    else text = `${b.count} flows`;
    placedPills.push({ x: labelPt.x, y: labelPt.y, text, key: b.key, linkIds: b.linkIds, isHighlighted: hi, stroke, allMuted: b.allMuted });
  }

  const minSepY = 24 / zoom;
  placedPills.sort((a, b) => a.y - b.y);
  for (let i = 1; i < placedPills.length; i++) {
    for (let j = 0; j < i; j++) if (Math.abs(placedPills[i].x - placedPills[j].x) < 70 / zoom && Math.abs(placedPills[i].y - placedPills[j].y) < minSepY) placedPills[i].y = placedPills[j].y + minSepY;
  }
  for (const pill of placedPills) {
    ctx.save(); ctx.font = monoFont(600, 9.5 / zoom);
    const pw = ctx.measureText(pill.text).width + 12 / zoom, ph = 17 / zoom, px = pill.x - pw / 2, py = pill.y - ph / 2;
    ctx.globalAlpha = pill.allMuted ? 0.5 : 1;
    drawTextPill(ctx, px, py, pw, ph, 8.5 / zoom, theme.linkPillBg, pill.isHighlighted ? theme.ink : theme.inkSecondary, pill.text, px + 6 / zoom, pill.y + 0.5 / zoom, pill.isHighlighted ? pill.stroke : undefined, 1.2 / zoom);
    opts?.hitRegions.push({ kind: "bundle", cardId: pill.linkIds[0] ?? "", bundleKey: pill.key, linkIds: pill.linkIds, rect: { x: px - 6 / zoom, y: py - 6 / zoom, width: pw + 12 / zoom, height: ph + 12 / zoom } });
    ctx.restore();
  }
}

function drawWrappedTitle(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number): void {
  if (ctx.measureText(text).width <= maxW) { ctx.fillText(text, x, y); return; }
  const words = text.split(" ");
  let line1 = "", idx = 0;
  while (idx < words.length && ctx.measureText(line1 ? `${line1} ${words[idx]}` : words[idx]).width <= maxW) line1 = line1 ? `${line1} ${words[idx++]}` : words[idx++];
  if (!line1) { ctx.fillText(truncateToWidth(ctx, text, maxW), x, y); return; }
  ctx.fillText(line1, x, y);
  const rest = words.slice(idx).join(" ");
  if (rest) ctx.fillText(truncateToWidth(ctx, rest, maxW), x, y + lineH);
}

export function drawCardSemanticPlate(
  ctx: CanvasRenderingContext2D, card: Card, ce: CardEval | undefined, h: number,
  opts: { theme: ThemePalette; zoom: number; isSelected: boolean; isUpstream: boolean; isDownstream: boolean; hitRegions: HitRegion[] },
): void {
  const { theme: t, zoom } = opts, { x, y, width: w } = card.bounds;
  const failingGates = ce ? ce.gates.filter((g) => !g.pass) : [], hasFail = failingGates.length > 0, hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const hdrH = Math.min(h * 0.42, Math.max(32, 26 / zoom));

  ctx.save(); drawPill(ctx, x, y, w, h, 8, t.cardBg);
  ctx.save(); roundRect(ctx, x, y, w, h, 8); ctx.clip();
  ctx.fillStyle = t.cardHeaderBg; ctx.fillRect(x, y, w, hdrH);
  ctx.fillStyle = t.divider; ctx.fillRect(x, y + hdrH, w, 1 / zoom);
  ctx.restore();
  ctx.save(); ctx.globalAlpha *= opts.isSelected ? 1 : hasFail ? 0.72 : opts.isUpstream || opts.isDownstream ? 0.8 : 1;
  roundRect(ctx, x, y, w, h, 8);
  ctx.strokeStyle = opts.isSelected ? t.cardSelectedBorder : hasFail ? t.failFg : opts.isUpstream ? t.amberFg : opts.isDownstream ? t.accent : t.cardBorder;
  ctx.lineWidth = (opts.isSelected ? 1.8 : hasFail ? 1.3 : opts.isUpstream || opts.isDownstream ? 1.3 : 1.0) / zoom; ctx.stroke(); ctx.restore();

  const padX = 12, midHdrY = y + hdrH * 0.5;
  let titleMaxW = w - padX * 2;
  if (hasFail || hasPass) {
    const worst = failingGates[0] ?? ce?.gates[0], pct = worst?.marginPct != null ? `${worst.marginPct >= 0 ? "+" : ""}${Math.round(worst.marginPct)}%` : "";
    const gText = hasFail ? `✕ ${pct || failingGates.length}` : pct ? `✓ ${pct}` : "✓";
    ctx.font = monoFont(600, Math.min(16, 9 / zoom));
    const gw = ctx.measureText(gText).width + 10 / zoom, gh = 16 / zoom, bx = x + w - padX - gw;
    drawTextPill(ctx, bx, midHdrY - gh / 2, gw, gh, 4 / zoom, hasFail ? t.failBg : t.passBg, hasFail ? t.failFg : t.passFg, gText, bx + 5 / zoom, midHdrY + 0.5 / zoom);
    titleMaxW = Math.max(60, bx - (x + padX) - 8);
  }
  const activeTab = card.model?.tabs.find((tb) => tb.id === (ce?.activeTab ?? card.model?.activeTab));
  const plateTitle = card.model && card.model.tabs.length > 1 && activeTab ? activeTab.name : card.name;
  ctx.font = sansFont(600, Math.min(18, 10.5 / zoom)); ctx.fillStyle = t.ink; ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, plateTitle, titleMaxW), x + padX, midHdrY);

  const firstSym = pickPrimarySymbol(card, ce);
  if (firstSym) {
    const [symKey, symVal] = firstSym, nominalOnly = compactValueText(symVal.formatted).split("±")[0].trim();
    const bodyTop = y + hdrH + 10, bodyBot = y + h - 10, bodyMid = (bodyTop + bodyBot) * 0.5;
    const symPx = Math.min(14, 8.5 / zoom), valPx = Math.min(24, 14 / zoom);
    ctx.textBaseline = "bottom"; ctx.fillStyle = t.inkMuted;
    drawFormattedMath(ctx, symKey, x + padX, bodyMid - 2, w - padX * 2, monoFont(500, symPx));
    ctx.font = monoFont(600, valPx); ctx.fillStyle = t.ink; ctx.textBaseline = "top";
    ctx.fillText(truncateToWidth(ctx, nominalOnly, w - padX * 2), x + padX, bodyMid + 1);
    const worstGate = ce?.gates[0];
    if (worstGate?.marginPct != null) {
      const barY = y + h - 7, barW = w - padX * 2, frac = Math.max(0.06, Math.min(1, (worstGate.marginPct + 25) / 75));
      ctx.fillStyle = t.gaugeTrack; ctx.fillRect(x + padX, barY, barW, 2.5 / zoom);
      ctx.fillStyle = worstGate.pass ? (worstGate.marginPct < 15 ? t.amberFg : t.passFg) : t.failFg;
      ctx.fillRect(x + padX, barY, barW * frac, 2.5 / zoom);
    }
  }
  opts.hitRegions.push({ kind: "title", cardId: card.id, rect: { x, y, width: w, height: h } });
  ctx.restore();
}
