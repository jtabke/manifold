import type { CaseOverlayPreview } from "../engine/client.ts";
import type { Card, Document, EvaluatedSnapshot, FeasibleMap2DResult } from "../engine/generated/index.ts";
import { formatScaledUnit, parseAnyQuantity } from "./mathFormat.ts";
import { FONT_MONO_BOLD, FONT_SMALL, MONO_FAMILY, drawRightBadge, getTheme, roundRect, subsystemAccent, truncateToWidth, type ThemeId, type ThemePalette } from "./theme.ts";

export const MAP2D_PAD = { l: 34, r: 8, t: 8, b: 22 } as const;

export interface DrawMap2DOptions {
  doc?: Document;
  snap?: EvaluatedSnapshot;
  theme?: ThemeId;
  cursorX?: number;
  cursorY?: number;
  showCrosshair?: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * clamp(t, 0, 1));
const fmtNum = (v: number, sig = 3): string => (Number.isFinite(v) ? Number(v.toPrecision(sig)).toString() : "0");
const fmtValUnit = (v: number, u: string, sig = 3): string => (u && u !== "1" ? `${fmtNum(v, sig)} ${u}` : fmtNum(v, sig));
const fmtCompact = (v: number): string => {
  if (!Number.isFinite(v)) return "0";
  const a = Math.abs(v);
  return a >= 1e9 ? `${fmtNum(v / 1e9)}G` : a >= 1e6 ? `${fmtNum(v / 1e6)}M` : a >= 1e4 ? `${fmtNum(v / 1e3)}k` : a > 0 && a < 1e-3 ? v.toExponential(1) : fmtNum(v);
};
const fmtDisplayValUnit = (v: number, u: string): string => {
  if (!u || u === "1") return fmtCompact(v);
  const p = /^[A-Za-z]+$/.test(u) ? parseAnyQuantity(`${v} ${u}`) : null;
  return p ? formatScaledUnit(p.value, p.baseUnit) : `${fmtCompact(v)} ${u}`;
};

export function marginRgb(m: number, isDark = true): [number, number, number] {
  const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
    [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const c: [number, number, number] =
    m <= -10 ? [165, 28, 36]
    : m < 0 ? mix([165, 28, 36], [220, 72, 54], (m + 10) / 10)
    : m <= 5 ? mix([217, 138, 20], [114, 184, 74], m / 5)
    : m < 10 ? mix([114, 184, 74], [20, 160, 92], (m - 5) / 5)
    : [16, 148, 86];
  return isDark ? c : [lerp(c[0], 255, 0.14), lerp(c[1], 255, 0.14), lerp(c[2], 255, 0.14)];
}

export function ensembleAxisBand(doc: Document, snap: EvaluatedSnapshot, cardId: string, sym: string): [number, number] | null {
  const val = snap.cards[cardId]?.symbols[sym]?.value;
  if (!val || val.kind !== "ensemble" || !Number.isFinite(val.min) || !Number.isFinite(val.max) || val.max <= val.min) return null;
  const card = doc.cards[cardId];
  const scaleBy = card?.model?.symbols[sym]?.scaleBy ?? "none";
  let div = 1;
  if (scaleBy === "installedCount") div = Math.max(1, card?.count ?? 1);
  else if (scaleBy === "activeCount") {
    let ac = card?.activeCount ?? card?.count ?? 1;
    for (const cid of snap.activeCases) {
      const ov = doc.cases.find((k) => k.id === cid)?.activeCounts[cardId];
      if (ov !== undefined) ac = ov;
    }
    div = Math.max(1, ac);
  }
  return [val.min / div, val.max / div];
}

export function map2DOverlay(res: FeasibleMap2DResult, xVal: number, yVal: number): CaseOverlayPreview {
  const xv = fmtValUnit(xVal, res.xUnit, 5), yv = fmtValUnit(yVal, res.yUnit, 5);
  return { summary: `${res.xSymbol}=${xv}, ${res.ySymbol}=${yv}`, overrides: { [`${res.xCardId}.${res.xSymbol}`]: xv, [`${res.yCardId}.${res.ySymbol}`]: yv } };
}

export function drawMap2DCrosshair(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  res: FeasibleMap2DResult, cursorX: number, cursorY: number, drawDot = true,
): void {
  const { l, r, t, b } = MAP2D_PAD, pw = Math.max(1, w - l - r), ph = Math.max(1, h - t - b), n = res.resolution;
  const xLo = res.xValues[0] ?? 0, xHi = res.xValues[n - 1] ?? 1, yLo = res.yValues[0] ?? 0, yHi = res.yValues[n - 1] ?? 1;
  const px = x + l + clamp((cursorX - xLo) / Math.max(1e-30, Math.abs(xHi - xLo)), 0, 1) * pw;
  const py = y + t + (1 - clamp((cursorY - yLo) / Math.max(1e-30, Math.abs(yHi - yLo)), 0, 1)) * ph;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.72)"; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(x + l, py); ctx.lineTo(x + l + pw, py); ctx.moveTo(px, y + t); ctx.lineTo(px, y + t + ph); ctx.stroke();
  ctx.setLineDash([]);
  if (drawDot) {
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

export function drawMap2DCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, res: FeasibleMap2DResult, opts: DrawMap2DOptions = {}): void {
  const { l: padL, r: padR, t: padT, b: padB } = MAP2D_PAD;
  const pw = Math.max(1, w - padL - padR), ph = Math.max(1, h - padT - padB), n = res.resolution;
  const themeDef = opts.theme ? getTheme(opts.theme) : null;
  const isDark = themeDef ? themeDef.polarity === "dark" : true;
  ctx.clearRect(0, 0, w, h);
  if (n <= 0 || res.worstMarginPct.length < n * n) return;
  const cw = pw / n, ch = ph / n;

  for (let yi = 0; yi < n; yi++) {
    const yTop = padT + (n - 1 - yi) * ch;
    for (let xi = 0; xi < n; xi++) {
      const [r, g, b] = marginRgb(res.worstMarginPct[yi * n + xi] ?? 0, isDark);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(padL + xi * cw, yTop, Math.ceil(cw + 0.5), Math.ceil(ch + 0.5));
    }
  }

  const wallSums = new Map<number, { sx: number; sy: number; count: number }>();
  const addWall = (failIdx: number, mx: number, my: number) => {
    const gi = res.bindingGateIndex[failIdx] ?? -1;
    if (gi < 0 || !res.gates[gi]) return;
    const cur = wallSums.get(gi);
    if (cur) { cur.sx += mx; cur.sy += my; cur.count++; } else wallSums.set(gi, { sx: mx, sy: my, count: 1 });
  };
  ctx.strokeStyle = "rgba(255,255,255,0.92)"; ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let yi = 0; yi < n; yi++) {
    const yTop = padT + (n - 1 - yi) * ch;
    for (let xi = 0; xi < n; xi++) {
      const idx = yi * n + xi, pass = (res.worstMarginPct[idx] ?? 0) >= 0;
      if (xi + 1 < n && ((res.worstMarginPct[idx + 1] ?? 0) >= 0) !== pass) {
        const ex = padL + (xi + 1) * cw;
        ctx.moveTo(ex, yTop); ctx.lineTo(ex, yTop + ch); addWall(pass ? idx + 1 : idx, ex, yTop + ch * 0.5);
      }
      if (yi + 1 < n && ((res.worstMarginPct[(yi + 1) * n + xi] ?? 0) >= 0) !== pass) {
        const ex = padL + xi * cw;
        ctx.moveTo(ex, yTop); ctx.lineTo(ex + cw, yTop); addWall(pass ? (yi + 1) * n + xi : idx, ex + cw * 0.5, yTop);
      }
    }
  }
  ctx.stroke();

  ctx.strokeStyle = themeDef?.palette.cardBorder ?? "rgba(148,163,184,0.35)"; ctx.lineWidth = 1;
  ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

  const xLo = res.xValues[0] ?? 0, xHi = res.xValues[n - 1] ?? 1, yLo = res.yValues[0] ?? 0, yHi = res.yValues[n - 1] ?? 1;
  const toPxX = (v: number) => padL + ((v - xLo) / Math.max(1e-30, Math.abs(xHi - xLo))) * pw;
  const toPxY = (v: number) => padT + (1 - (v - yLo) / Math.max(1e-30, Math.abs(yHi - yLo))) * ph;

  ctx.fillStyle = themeDef?.palette.inkMuted ?? "#94a3b8"; ctx.font = `9px ${MONO_FAMILY}`;
  ctx.textBaseline = "middle"; ctx.textAlign = "right";
  ctx.fillText(fmtCompact(yHi), padL - 4, padT + 4); ctx.fillText(fmtCompact(yLo), padL - 4, padT + ph - 3);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
  ctx.fillText(fmtDisplayValUnit(xLo, res.xUnit), padL, h - 6);
  ctx.textAlign = "right"; ctx.fillText(fmtDisplayValUnit(xHi, res.xUnit), padL + pw, h - 6);
  ctx.textAlign = "left";

  const cx0 = toPxX(res.xCurrent), cy0 = toPxY(res.yCurrent);
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [{ x: cx0 - 8, y: cy0 - 8, w: 16, h: 16 }];
  ctx.save(); ctx.font = `600 10px ${MONO_FAMILY}`; ctx.textBaseline = "middle";
  for (const [gi, acc] of [...wallSums.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 3)) {
    const raw = res.gates[gi].raw.trim(), lbl = raw.length > 16 ? `${raw.slice(0, 15)}…` : raw;
    const bw = ctx.measureText(lbl).width + 8, bh = 14;
    const bx = clamp(acc.sx / acc.count - bw * 0.5, padL + 3, padL + pw - bw - 3);
    let by = clamp(acc.sy / acc.count - bh * 0.5, padT + 3, padT + ph - bh - 3);
    const hit = (y0: number) => placed.some((p) => bx < p.x + p.w + 2 && bx + bw + 2 > p.x && y0 < p.y + p.h + 2 && y0 + bh + 2 > p.y);
    if (hit(by)) {
      const dn = Math.min(padT + ph - bh - 3, by + bh + 3), up = Math.max(padT + 3, by - bh - 3);
      by = !hit(dn) ? dn : !hit(up) ? up : by;
    }
    if (hit(by)) continue;
    placed.push({ x: bx, y: by, w: bw, h: bh });
    roundRect(ctx, bx, by, bw, bh, 3);
    ctx.fillStyle = "rgba(15,23,42,0.86)"; ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = "#f8fafc"; ctx.fillText(lbl, bx + 4, by + bh * 0.5 + 0.5);
  }
  ctx.restore();

  ctx.save();
  const xBand = opts.doc && opts.snap ? ensembleAxisBand(opts.doc, opts.snap, res.xCardId, res.xSymbol) : null;
  const yBand = opts.doc && opts.snap ? ensembleAxisBand(opts.doc, opts.snap, res.yCardId, res.ySymbol) : null;
  if (xBand || yBand) {
    const rx0 = clamp(xBand ? toPxX(xBand[0]) : cx0 - 4, padL, padL + pw), rx1 = clamp(xBand ? toPxX(xBand[1]) : cx0 + 4, padL, padL + pw);
    const ry0 = clamp(yBand ? toPxY(yBand[1]) : cy0 - 4, padT, padT + ph), ry1 = clamp(yBand ? toPxY(yBand[0]) : cy0 + 4, padT, padT + ph);
    ctx.fillStyle = "rgba(245,158,11,0.14)"; ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 1.4; ctx.setLineDash([3, 2]);
    ctx.fillRect(rx0, ry0, Math.max(2, rx1 - rx0), Math.max(2, ry1 - ry0));
    ctx.strokeRect(rx0, ry0, Math.max(2, rx1 - rx0), Math.max(2, ry1 - ry0));
    ctx.setLineDash([]);
  }
  ctx.fillStyle = "rgba(15,23,42,0.75)"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(cx0, cy0 - 5); ctx.lineTo(cx0 + 5, cy0); ctx.lineTo(cx0, cy0 + 5); ctx.lineTo(cx0 - 5, cy0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();

  if (opts.cursorX !== undefined && opts.cursorY !== undefined) drawMap2DCrosshair(ctx, 0, 0, w, h, res, opts.cursorX, opts.cursorY, true);
  else if (opts.showCrosshair) drawMap2DCrosshair(ctx, 0, 0, w, h, res, res.xCurrent, res.yCurrent, false);
}

function normQty(val: { kind: string; value?: number; nominal?: number; unit?: string } | undefined): { baseUnit: string; mag: number } | null {
  const raw = val?.kind === "scalar" ? val.value : val?.kind === "ensemble" ? val.nominal : NaN;
  if (raw === undefined || !Number.isFinite(raw) || Math.abs(raw) <= 0) return null;
  const u = val?.unit && val.unit !== "1" ? val.unit : "";
  const p = u ? parseAnyQuantity(`${Math.abs(raw)} ${u}`) : { baseUnit: "", value: Math.abs(raw) };
  return p && p.value > 0 ? { baseUnit: p.baseUnit, mag: p.value } : null;
}

function pickUnitGroup<T>(groups: Map<string, { items: T[]; total: number }>, prefUnit: string): [string, T[]] {
  if (prefUnit && groups.has(prefUnit)) return [prefUnit, groups.get(prefUnit)!.items];
  let bestU = "", bestN = 0, bestSum = 0;
  for (const [u, g] of groups) {
    if (g.items.length > bestN || (g.items.length === bestN && g.total > bestSum)) { bestU = u; bestN = g.items.length; bestSum = g.total; }
  }
  return [bestU, bestU ? groups.get(bestU)!.items : []];
}

export function drawSankeyViewCard(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  doc: Document, snap: EvaluatedSnapshot, theme: ThemePalette, card: Card,
): void {
  const vx = x + 8, vy = y + 38, vw = Math.max(40, w - 16), vh = Math.max(36, h - 46);
  const okLinks = new Set(snap.links.filter((le) => le.status === "ok").map((le) => le.linkId));
  const groups = new Map<string, { items: Array<{ fromId: string; toId: string; mag: number; color: string }>; total: number }>();

  for (const link of Object.values(doc.links)) {
    if (link.muted || link.kind.type !== "flow" || !okLinks.has(link.id) || link.from.anchor !== "symbol") continue;
    const fc = doc.cards[link.from.cardId], tc = doc.cards[link.to.cardId];
    const norm = fc && tc && fc.id !== tc.id ? normQty(snap.cards[fc.id]?.symbols[link.from.symbol]?.value) : null;
    if (!norm || !fc || !tc) continue;
    const g = groups.get(norm.baseUnit) ?? groups.set(norm.baseUnit, { items: [], total: 0 }).get(norm.baseUnit)!;
    g.items.push({ fromId: fc.id, toId: tc.id, mag: norm.mag, color: subsystemAccent(fc.tags) });
    g.total += norm.mag;
  }

  const prefRaw = typeof card.metadata?.unit === "string" ? card.metadata.unit.trim() : "";
  const prefUnit = prefRaw ? (parseAnyQuantity(`1 ${prefRaw}`)?.baseUnit ?? prefRaw) : "";
  const [chosenUnit, edges] = pickUnitGroup(groups, prefUnit);

  ctx.save();
  roundRect(ctx, vx, vy, vw, vh, 5);
  ctx.clip();

  if (edges.length < 2) {
    const byUnit = new Map<string, { items: Array<{ card: Card; mag: number }>; total: number }>();
    for (const c of Object.values(doc.cards)) {
      if (c.muted || c.visual?.type === "view" || !snap.cards[c.id]) continue;
      const best = new Map<string, number>();
      for (const se of Object.values(snap.cards[c.id].symbols)) {
        const n = normQty(se.value);
        if (n?.baseUnit) best.set(n.baseUnit, Math.max(best.get(n.baseUnit) ?? 0, n.mag));
      }
      for (const [u, mag] of best) {
        const g = byUnit.get(u) ?? byUnit.set(u, { items: [], total: 0 }).get(u)!;
        g.items.push({ card: c, mag }); g.total += mag;
      }
    }
    const [barUnit, rawItems] = pickUnitGroup(byUnit, prefUnit);
    const items = [...rawItems].sort((a, b) => b.mag - a.mag).slice(0, Math.max(1, Math.floor((vh - 20) / 22)));
    if (barUnit) drawRightBadge(ctx, vx + vw - 2, vy + 9, barUnit, theme.pillBg, theme.inkSecondary, theme.divider);
    if (!items.length) {
      ctx.font = FONT_SMALL; ctx.fillStyle = theme.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("Connect ≥ 2 flow links to visualize Sankey", vx + vw / 2, vy + vh / 2);
      ctx.restore(); return;
    }
    const maxMag = Math.max(1e-30, items[0].mag);
    let ry = vy + 22;
    for (const item of items) {
      const valTxt = formatScaledUnit(item.mag, barUnit);
      ctx.font = FONT_MONO_BOLD;
      const lblW = Math.min(vw * 0.42, 92), barX = vx + lblW + 6, barW = Math.max(16, vw - lblW - ctx.measureText(valTxt).width - 16);
      ctx.font = FONT_SMALL; ctx.fillStyle = theme.inkSecondary; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.fillText(truncateToWidth(ctx, item.card.name, lblW), vx + 2, ry + 7);
      roundRect(ctx, barX, ry + 2, barW, 10, 3); ctx.fillStyle = theme.gaugeTrack; ctx.fill();
      roundRect(ctx, barX, ry + 2, Math.max(4, barW * (item.mag / maxMag)), 10, 3); ctx.fillStyle = subsystemAccent(item.card.tags); ctx.fill();
      ctx.font = FONT_MONO_BOLD; ctx.fillStyle = theme.ink; ctx.textAlign = "right";
      ctx.fillText(valTxt, vx + vw - 2, ry + 7);
      ry += 22;
    }
    ctx.restore(); return;
  }

  drawRightBadge(ctx, vx + vw - 2, vy + 9, chosenUnit || "1", theme.pillBg, theme.inkSecondary, theme.divider);
  const inSum = new Map<string, number>(), outSum = new Map<string, number>(), nodeIds = new Set<string>();
  for (const e of edges) {
    nodeIds.add(e.fromId); nodeIds.add(e.toId);
    outSum.set(e.fromId, (outSum.get(e.fromId) ?? 0) + e.mag);
    inSum.set(e.toId, (inSum.get(e.toId) ?? 0) + e.mag);
  }
  const hasMid = [...nodeIds].some((id) => (inSum.get(id) ?? 0) > 0 && (outSum.get(id) ?? 0) > 0);
  const cols: string[][] = hasMid ? [[], [], []] : [[], []];
  for (const id of nodeIds) cols[!(inSum.get(id) ?? 0) ? 0 : !(outSum.get(id) ?? 0) ? cols.length - 1 : 1].push(id);
  const nonEmpty = cols.filter((c) => c.length > 0);
  const nodeMag = (id: string) => Math.max(inSum.get(id) ?? 0, outSum.get(id) ?? 0);
  const plotTop = vy + 22, plotH = Math.max(24, vh - 26), nodeW = 7, gap = 7;
  let scale = Infinity;
  for (const col of nonEmpty) {
    const total = col.reduce((s, id) => s + nodeMag(id), 0);
    if (total > 0) scale = Math.min(scale, Math.max(12, plotH - gap * Math.max(0, col.length - 1)) / total);
  }
  if (!Number.isFinite(scale)) scale = 1;

  const colStep = nonEmpty.length > 1 ? (vw - nodeW - 4) / (nonEmpty.length - 1) : 0;
  const pos = new Map<string, { x: number; y: number; h: number; col: number; outY: number; inY: number }>();
  nonEmpty.forEach((col, ci) => {
    col.sort((a, b) => nodeMag(b) - nodeMag(a));
    const colH = col.reduce((s, id) => s + Math.max(6, nodeMag(id) * scale), 0) + gap * Math.max(0, col.length - 1);
    let ny = plotTop + Math.max(0, (plotH - colH) * 0.5);
    for (const id of col) {
      const nh = Math.max(6, nodeMag(id) * scale);
      pos.set(id, { x: vx + 2 + ci * colStep, y: ny, h: nh, col: ci, outY: ny, inY: ny });
      ny += nh + gap;
    }
  });

  for (const e of edges) {
    const src = pos.get(e.fromId), dst = pos.get(e.toId);
    if (!src || !dst) continue;
    const rh = Math.max(2, Math.min(e.mag * scale, src.h, dst.h)), y0 = src.outY, y1 = dst.inY;
    src.outY = Math.min(src.y + src.h, src.outY + rh); dst.inY = Math.min(dst.y + dst.h, dst.inY + rh);
    const x0 = src.x + nodeW, x1 = dst.x, mx = (x0 + x1) * 0.5;
    ctx.save(); ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
    ctx.lineTo(x1, y1 + rh); ctx.bezierCurveTo(mx, y1 + rh, mx, y0 + rh, x0, y0 + rh); ctx.closePath();
    ctx.globalAlpha = 0.28; ctx.fillStyle = e.color; ctx.fill();
    ctx.globalAlpha = 0.55; ctx.strokeStyle = e.color; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }

  for (const [id, p] of pos) {
    const c = doc.cards[id];
    if (!c) continue;
    roundRect(ctx, p.x, p.y, nodeW, p.h, 2); ctx.fillStyle = subsystemAccent(c.tags); ctx.fill();
    const isRight = p.col === nonEmpty.length - 1, lx = isRight ? p.x - 5 : p.x + nodeW + 5, midY = p.y + p.h * 0.5;
    ctx.textAlign = isRight ? "right" : "left"; ctx.textBaseline = "middle";
    ctx.font = FONT_SMALL; ctx.fillStyle = theme.ink;
    ctx.fillText(truncateToWidth(ctx, c.name, Math.max(30, colStep * 0.40 - 6)), lx, p.h >= 22 ? midY - 5 : midY);
    if (p.h >= 22) {
      ctx.font = FONT_MONO_BOLD; ctx.fillStyle = theme.inkMuted;
      ctx.fillText(formatScaledUnit(nodeMag(id), chosenUnit), lx, midY + 7);
    }
  }
  ctx.restore();
}
