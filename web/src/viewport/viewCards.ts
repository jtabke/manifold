import type { CaseOverlayPreview } from "../engine/client.ts";
import type { Card, Document, EvaluatedSnapshot, FeasibleMap2DResult, FeasibleMap3DResult, ParetoResult, TornadoResult } from "../engine/generated/index.ts";
import { effectiveActiveCount } from "../state.ts";
import { clamp, fmtCompact, fmtDisplayValUnit, fmtNum, fmtValUnit, formatScaledUnit, parseAnyQuantity } from "./mathFormat.ts";
import type { HitRegion } from "./renderer.ts";
import { FONT_MONO_BOLD, FONT_SMALL, MONO_FAMILY, drawPill, drawRightBadge, drawTextPill, getTheme, gradeDash, roundRect, subsystemAccent, truncateToWidth, type ThemeId, type ThemePalette } from "./theme.ts";

export const MAP2D_PAD = { l: 34, r: 8, t: 8, b: 22 } as const;
export interface DrawMap2DOptions { doc?: Document; snap?: EvaluatedSnapshot; theme?: ThemeId; cursorX?: number; cursorY?: number; showCrosshair?: boolean; hoverGateIndex?: number; }
/** Placed wall label pill in normalized `[0..1]` map-canvas coords (for `mapWall` hit regions). */
export interface MapWallPill { gateIndex: number; x: number; y: number; w: number; h: number }

const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * clamp(t, 0, 1));

function map2DGeom(w: number, h: number, res: FeasibleMap2DResult) {
  const { l, r, t, b } = MAP2D_PAD, pw = Math.max(1, w - l - r), ph = Math.max(1, h - t - b), n = res.resolution;
  const xLo = res.xValues[0] ?? 0, xHi = res.xValues[n - 1] ?? 1, yLo = res.yValues[0] ?? 0, yHi = res.yValues[n - 1] ?? 1;
  const dx = Math.max(1e-30, Math.abs(xHi - xLo)), dy = Math.max(1e-30, Math.abs(yHi - yLo));
  return {
    l, t, pw, ph, n, xLo, xHi, yLo, yHi,
    toPxX: (v: number, cl = false) => l + (cl ? clamp((v - xLo) / dx, 0, 1) : (v - xLo) / dx) * pw,
    toPxY: (v: number, cl = false) => t + (1 - (cl ? clamp((v - yLo) / dy, 0, 1) : (v - yLo) / dy)) * ph,
  };
}

export function marginRgb(m: number, isDark = true): [number, number, number] {
  const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const c: [number, number, number] = m <= -10 ? [165, 28, 36] : m < 0 ? mix([165, 28, 36], [220, 72, 54], (m + 10) / 10)
    : m <= 5 ? mix([217, 138, 20], [114, 184, 74], m / 5) : m < 10 ? mix([114, 184, 74], [20, 160, 92], (m - 5) / 5) : [16, 148, 86];
  return isDark ? c : [lerp(c[0], 255, 0.14), lerp(c[1], 255, 0.14), lerp(c[2], 255, 0.14)];
}

export function ensembleAxisBand(doc: Document, snap: EvaluatedSnapshot, cardId: string, sym: string): [number, number] | null {
  const val = snap.cards[cardId]?.symbols[sym]?.value;
  if (!val || val.kind !== "ensemble" || !Number.isFinite(val.min) || !Number.isFinite(val.max) || val.max <= val.min) return null;
  const card = doc.cards[cardId], scaleBy = card?.model?.symbols[sym]?.scaleBy ?? "none";
  const div = scaleBy === "installedCount" ? Math.max(1, card?.count ?? 1)
    : scaleBy === "activeCount" && card ? Math.max(1, effectiveActiveCount(doc, card, snap.activeCases)) : 1;
  const offset = val.absolute ? 273.15 : 0;
  return [(val.min - offset) / div, (val.max - offset) / div];
}

export function map2DOverlay(res: FeasibleMap2DResult, xVal: number, yVal: number): CaseOverlayPreview {
  const xv = fmtValUnit(xVal, res.xUnit, 5), yv = fmtValUnit(yVal, res.yUnit, 5);
  return { summary: `${res.xSymbol}=${xv}, ${res.ySymbol}=${yv}`, overrides: { [`${res.xCardId}.${res.xSymbol}`]: xv, [`${res.yCardId}.${res.ySymbol}`]: yv } };
}

export function drawMap2DCrosshair(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, res: FeasibleMap2DResult, cursorX: number, cursorY: number, drawDot = true): void {
  const { l, t, pw, ph, toPxX, toPxY } = map2DGeom(w, h, res);
  const px = x + toPxX(cursorX, true), py = y + toPxY(cursorY, true);
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.72)"; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(x + l, py); ctx.lineTo(x + l + pw, py); ctx.moveTo(px, y + t); ctx.lineTo(px, y + t + ph); ctx.stroke();
  ctx.setLineDash([]);
  if (drawDot) { ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

function drawProposalVector(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  ctx.save(); ctx.strokeStyle = "#38bdf8"; ctx.fillStyle = "#38bdf8"; ctx.lineWidth = 1.8;
  ctx.shadowColor = "#38bdf8"; ctx.shadowBlur = 8;
  if (len > 4) {
    ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]);
    const ang = Math.atan2(dy, dx);
    ctx.beginPath(); ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - Math.cos(ang - 0.42) * 7, y1 - Math.sin(ang - 0.42) * 7);
    ctx.lineTo(x1 - Math.cos(ang + 0.42) * 7, y1 - Math.sin(ang + 0.42) * 7);
    ctx.closePath(); ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const r = i % 2 === 0 ? 6 : 2.6, a = (i * Math.PI) / 4 - Math.PI / 2; const px = x1 + Math.cos(a) * r, py = y1 + Math.sin(a) * r; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
  ctx.closePath(); ctx.fill(); ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
}

export function drawMap2DProposal(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, res: FeasibleMap2DResult, propX: number, propY: number): void {
  const { toPxX, toPxY } = map2DGeom(w, h, res);
  drawProposalVector(ctx, x + toPxX(res.xCurrent, true), y + toPxY(res.yCurrent, true), x + toPxX(propX, true), y + toPxY(propY, true));
}

/** 45° hatch over every cell where `gateIndex` is the sole blocker (reads Rust's `soleBlockerGateIndex`; zero recompute). */
export function drawMap2DSoleHatch(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, res: FeasibleMap2DResult, gateIndex: number, stroke: string): void {
  const sole = res.soleBlockerGateIndex, { l, t, pw, ph, n } = map2DGeom(w, h, res);
  if (!sole || n <= 0 || !sole.includes(gateIndex)) return;
  const cw = pw / n, ch = ph / n;
  ctx.save(); ctx.beginPath();
  for (let i = 0; i < n * n; i++) if (sole[i] === gateIndex) ctx.rect(x + l + (i % n) * cw, y + t + (n - 1 - Math.floor(i / n)) * ch, cw + 0.5, ch + 0.5);
  ctx.clip(); ctx.beginPath();
  for (let d = -ph; d < pw; d += 5) { ctx.moveTo(x + l + d, y + t + ph); ctx.lineTo(x + l + d + ph, y + t); }
  ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.globalAlpha = 0.8; ctx.stroke(); ctx.restore();
}

export function drawMap2DCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, res: FeasibleMap2DResult, opts: DrawMap2DOptions = {}): MapWallPill[] {
  const { l: padL, t: padT, pw, ph, n, xLo, xHi, yLo, yHi, toPxX, toPxY } = map2DGeom(w, h, res);
  const themeDef = opts.theme ? getTheme(opts.theme) : null, isDark = themeDef ? themeDef.polarity === "dark" : true, pills: MapWallPill[] = [];
  ctx.clearRect(0, 0, w, h);
  if (n <= 0 || res.worstMarginPct.length < n * n) return pills;
  const cw = pw / n, ch = ph / n;
  for (let yi = 0; yi < n; yi++) {
    const yTop = padT + (n - 1 - yi) * ch;
    for (let xi = 0; xi < n; xi++) {
      const [r, g, b] = marginRgb(res.worstMarginPct[yi * n + xi] ?? 0, isDark);
      ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(padL + xi * cw, yTop, Math.ceil(cw + 0.5), Math.ceil(ch + 0.5));
    }
  }

  const walls = res.walls ?? [];
  ctx.save();
  for (const wall of walls) {
    const grade = wall.visualGrade ?? "guess";
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.92)" : "rgba(15,23,42,0.88)";
    ctx.lineWidth = grade === "wall" ? 2 : grade === "target" ? 1.5 : 1.2;
    ctx.globalAlpha = grade === "guess" ? 0.65 : 0.94;
    ctx.setLineDash(gradeDash(grade));
    ctx.beginPath();
    for (let i = 0; i + 3 < wall.segments.length; i += 4) {
      const x1 = padL + wall.segments[i] * pw, y1 = padT + (1 - wall.segments[i + 1]) * ph;
      const x2 = padL + wall.segments[i + 2] * pw, y2 = padT + (1 - wall.segments[i + 3]) * ph;
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    if (grade === "wall") {
      ctx.setLineDash([]); ctx.lineWidth = 0.9; ctx.globalAlpha = 0.45; ctx.beginPath();
      const [nx, ny] = wall.failNormal;
      for (let i = 0; i + 3 < wall.segments.length; i += 12) {
        const mx = padL + 0.5 * (wall.segments[i] + wall.segments[i + 2]) * pw;
        const my = padT + (1 - 0.5 * (wall.segments[i + 1] + wall.segments[i + 3])) * ph;
        ctx.moveTo(mx, my); ctx.lineTo(mx + nx * 4.5, my - ny * 4.5);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
  if (opts.hoverGateIndex !== undefined) drawMap2DSoleHatch(ctx, 0, 0, w, h, res, opts.hoverGateIndex, isDark ? "#f8fafc" : "#0f172a");

  ctx.strokeStyle = themeDef?.palette.cardBorder ?? "rgba(148,163,184,0.35)"; ctx.lineWidth = 1; ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
  ctx.fillStyle = themeDef?.palette.inkMuted ?? "#94a3b8"; ctx.font = `9px ${MONO_FAMILY}`;
  ctx.textBaseline = "middle"; ctx.textAlign = "right";
  ctx.fillText(fmtCompact(yHi), padL - 4, padT + 4); ctx.fillText(fmtCompact(yLo), padL - 4, padT + ph - 3);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left"; ctx.fillText(fmtDisplayValUnit(xLo, res.xUnit), padL, h - 6);
  ctx.textAlign = "right"; ctx.fillText(fmtDisplayValUnit(xHi, res.xUnit), padL + pw, h - 6); ctx.textAlign = "left";

  const cx0 = toPxX(res.xCurrent), cy0 = toPxY(res.yCurrent);
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [{ x: cx0 - 8, y: cy0 - 8, w: 16, h: 16 }];
  ctx.save(); ctx.textBaseline = "middle";
  for (const wall of [...walls].sort((a, b) => b.segments.length - a.segments.length).slice(0, 3)) {
    const gRef = res.gates[wall.gateIndex];
    if (!gRef) continue;
    const grade = wall.visualGrade ?? "guess";
    ctx.font = grade === "guess" ? `italic 500 10px ${MONO_FAMILY}` : `600 10px ${MONO_FAMILY}`;
    const raw = gRef.raw.trim(), lbl = raw.length > 16 ? `${raw.slice(0, 15)}…` : raw;
    const bw = ctx.measureText(lbl).width + 8, bh = 14;
    const ax = padL + wall.labelAnchor[0] * pw, ay = padT + (1 - wall.labelAnchor[1]) * ph;
    const bx = clamp(ax - bw * 0.5, padL + 3, padL + pw - bw - 3);
    let by = clamp(ay - bh * 0.5, padT + 3, padT + ph - bh - 3);
    const hit = (y0: number) => placed.some((p) => bx < p.x + p.w + 2 && bx + bw + 2 > p.x && y0 < p.y + p.h + 2 && y0 + bh + 2 > p.y);
    if (hit(by)) { const dn = Math.min(padT + ph - bh - 3, by + bh + 3), up = Math.max(padT + 3, by - bh - 3); by = !hit(dn) ? dn : !hit(up) ? up : by; }
    if (hit(by)) continue;
    placed.push({ x: bx, y: by, w: bw, h: bh }); pills.push({ gateIndex: wall.gateIndex, x: bx / w, y: by / h, w: bw / w, h: bh / h });
    ctx.setLineDash(grade === "target" ? [3, 2] : []);
    drawTextPill(ctx, bx, by, bw, bh, 3, isDark ? "rgba(15,23,42,0.86)" : "rgba(255,255,255,0.92)", grade === "guess" ? (themeDef?.palette.inkMuted ?? "#94a3b8") : (isDark ? "#f8fafc" : "#0f172a"), lbl, bx + 4, by + bh * 0.5 + 0.5, grade === "guess" ? undefined : (isDark ? "rgba(255,255,255,0.34)" : "rgba(15,23,42,0.28)"));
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
  ctx.fillStyle = isDark ? "rgba(15,23,42,0.75)" : "#ffffff"; ctx.strokeStyle = isDark ? "#fff" : "#0f172a"; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(cx0, cy0 - 5); ctx.lineTo(cx0 + 5, cy0); ctx.lineTo(cx0, cy0 + 5); ctx.lineTo(cx0 - 5, cy0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  if (opts.cursorX !== undefined && opts.cursorY !== undefined) drawMap2DCrosshair(ctx, 0, 0, w, h, res, opts.cursorX, opts.cursorY, true);
  else if (opts.showCrosshair) drawMap2DCrosshair(ctx, 0, 0, w, h, res, res.xCurrent, res.yCurrent, false);
  return pills;
}

export function drawMap3DVolume(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  res: FeasibleMap3DResult, yaw: number, pitch: number, t: ThemePalette, prop?: { x: number; y: number; z: number } | null,
): void {
  const n = res.resolution;
  if (n < 2 || res.worstMarginPct.length < n * n * n) return;
  const cx = x + w * 0.5, cy = y + h * 0.52, sc = Math.min(w, h) * 0.54;
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = (u: number, v: number, z: number) => {
    const px = u - 0.5, py = v - 0.5, pz = z - 0.5;
    const rx = px * cyaw - py * syaw, ry = px * syaw + py * cyaw;
    return { sx: cx + rx * sc, sy: cy + (ry * sp - pz * cp) * sc, depth: ry * cp + pz * sp };
  };
  ctx.save();
  ctx.fillStyle = t.plotBg; roundRect(ctx, x, y, w, h, 5); ctx.fill(); ctx.clip();
  const corners = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]].map(([u,v,z]) => proj(u,v,z));
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  ctx.strokeStyle = t.divider; ctx.lineWidth = 1; ctx.beginPath();
  for (const [a, b] of edges) { ctx.moveTo(corners[a].sx, corners[a].sy); ctx.lineTo(corners[b].sx, corners[b].sy); }
  ctx.stroke();

  const pts: Array<{ sx: number; sy: number; depth: number; m: number; pass: boolean }> = [];
  const step = n > 1 ? 1 / (n - 1) : 1;
  for (let zi = 0; zi < n; zi++) for (let yi = 0; yi < n; yi++) for (let xi = 0; xi < n; xi++) {
    const idx = (zi * n + yi) * n + xi, pass = (res.passingGates[idx] ?? 0) >= res.totalGates;
    if (!pass) continue;
    const p = proj(xi * step, yi * step, zi * step);
    pts.push({ sx: p.sx, sy: p.sy, depth: p.depth, m: res.worstMarginPct[idx] ?? 0, pass });
  }
  pts.sort((a, b) => a.depth - b.depth);
  const rad = Math.max(2.4, (sc / n) * 0.44);
  for (const p of pts) {
    const [r, g, b] = marginRgb(p.m, true);
    ctx.fillStyle = `rgba(${r},${g},${b},${p.m < 12 ? 0.88 : 0.62})`;
    ctx.beginPath(); ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2); ctx.fill();
  }

  const norm = (vals: number[], cur: number) => { const lo = vals[0] ?? 0, hi = vals[vals.length - 1] ?? 1; return clamp((cur - lo) / Math.max(1e-30, hi - lo), 0, 1); };
  const cu = norm(res.xValues, res.xCurrent), cv = norm(res.yValues, res.yCurrent), cz = norm(res.zValues, res.zCurrent);
  const curP = proj(cu, cv, cz), baseP = proj(cu, cv, 0);
  ctx.strokeStyle = "rgba(255,255,255,0.65)"; ctx.lineWidth = 1.1; ctx.setLineDash([2.5, 2.5]);
  ctx.beginPath(); ctx.moveTo(baseP.sx, baseP.sy); ctx.lineTo(curP.sx, curP.sy); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = t.accent; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(curP.sx, curP.sy, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  if (prop) {
    const pp = proj(norm(res.xValues, prop.x), norm(res.yValues, prop.y), norm(res.zValues, prop.z));
    drawProposalVector(ctx, curP.sx, curP.sy, pp.sx, pp.sy);
  }

  ctx.font = `600 9px ${MONO_FAMILY}`; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.textAlign = "center";
  const lx = proj(0.5, -0.14, 0), ly = proj(-0.14, 0.5, 0), lz = proj(-0.14, 0, 0.55);
  ctx.fillText(res.xSymbol, lx.sx, lx.sy); ctx.fillText(res.ySymbol, ly.sx, ly.sy); ctx.fillText(res.zSymbol, lz.sx, lz.sy);
  const pct = Math.round((pts.length / (n * n * n)) * 100);
  ctx.textAlign = "left"; ctx.fillStyle = pct > 0 ? t.passFg : t.failFg;
  ctx.fillText(`${pct}% vol · drag orbit · click voxel`, x + 7, y + h - 9);
  ctx.restore();
}

export function pickMap3DVoxel(x: number, y: number, w: number, h: number, res: FeasibleMap3DResult, yaw: number, pitch: number, clickX: number, clickY: number): { x: number; y: number; z: number; marginPct: number } | null {
  const n = res.resolution; if (n < 2 || res.worstMarginPct.length < n * n * n) return null;
  const cx = x + w * 0.5, cy = y + h * 0.52, sc = Math.min(w, h) * 0.54, cyaw = Math.cos(yaw), syaw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), step = 1 / (n - 1);
  let best: { x: number; y: number; z: number; marginPct: number; score: number } | null = null;
  for (let zi = 0; zi < n; zi++) for (let yi = 0; yi < n; yi++) for (let xi = 0; xi < n; xi++) {
    const idx = (zi * n + yi) * n + xi; if ((res.passingGates[idx] ?? 0) < res.totalGates) continue;
    const px = xi * step - 0.5, py = yi * step - 0.5, pz = zi * step - 0.5;
    const rx = px * cyaw - py * syaw, ry = px * syaw + py * cyaw, sx = cx + rx * sc, sy = cy + (ry * sp - pz * cp) * sc, d = Math.hypot(clickX - sx, clickY - sy);
    if (d <= 18 && (!best || d < best.score)) best = { x: res.xValues[xi], y: res.yValues[yi], z: res.zValues[zi], marginPct: res.worstMarginPct[idx] ?? 0, score: d };
  }
  return best ? { x: best.x, y: best.y, z: best.z, marginPct: best.marginPct } : null;
}

function normQty(val: { kind: string; value?: number; nominal?: number; unit?: string; absolute?: boolean } | undefined): { baseUnit: string; mag: number } | null {
  const raw0 = val?.kind === "scalar" ? val.value : val?.kind === "ensemble" ? val.nominal : NaN;
  if (raw0 === undefined || !Number.isFinite(raw0)) return null;
  const raw = val?.absolute ? raw0 - 273.15 : raw0;
  if (Math.abs(raw) <= 0) return null;
  const u = val?.unit && val.unit !== "1" ? val.unit : "";
  const p = u ? parseAnyQuantity(`${Math.abs(raw)} ${u}`) : { baseUnit: "", value: Math.abs(raw) };
  return p && p.value > 0 ? { baseUnit: p.baseUnit, mag: p.value } : null;
}

function pickUnitGroup<T>(groups: Map<string, { items: T[]; total: number }>, prefUnit: string): [string, T[]] {
  if (prefUnit && groups.has(prefUnit)) return [prefUnit, groups.get(prefUnit)!.items];
  let bestU = "", bestN = 0, bestSum = 0;
  for (const [u, g] of groups) if (g.items.length > bestN || (g.items.length === bestN && g.total > bestSum)) { bestU = u; bestN = g.items.length; bestSum = g.total; }
  return [bestU, bestU ? groups.get(bestU)!.items : []];
}

function topoSankeyColumns(nodeIds: Set<string>, edges: Array<{ fromId: string; toId: string }>): string[][] {
  const adj = new Map<string, Set<string>>(), inDeg = new Map<string, number>(), depth = new Map<string, number>();
  for (const id of nodeIds) { adj.set(id, new Set()); inDeg.set(id, 0); depth.set(id, 0); }
  for (const e of edges) if (!adj.get(e.fromId)!.has(e.toId)) { adj.get(e.fromId)!.add(e.toId); inDeg.set(e.toId, (inDeg.get(e.toId) ?? 0) + 1); }
  const q = [...nodeIds].filter((id) => !inDeg.get(id)), visited = new Set<string>();
  for (let qi = 0; qi < q.length; qi++) {
    const u = q[qi], du = depth.get(u) ?? 0; visited.add(u);
    for (const v of adj.get(u) ?? []) {
      if (du + 1 > (depth.get(v) ?? 0)) depth.set(v, du + 1);
      const deg = (inDeg.get(v) ?? 1) - 1; inDeg.set(v, deg); if (deg === 0) q.push(v);
    }
  }
  for (const id of nodeIds) {
    if (visited.has(id)) continue;
    let d = 0;
    for (const e of edges) if (e.toId === id && visited.has(e.fromId)) d = Math.max(d, (depth.get(e.fromId) ?? 0) + 1);
    depth.set(id, Math.min(d, Math.max(0, nodeIds.size - 1)));
  }
  const byCol = new Map<number, string[]>();
  for (const id of nodeIds) (byCol.get(depth.get(id) ?? 0) ?? byCol.set(depth.get(id) ?? 0, []).get(depth.get(id) ?? 0)!).push(id);
  return [...byCol.entries()].sort((a, b) => a[0] - b[0]).map(([, ids]) => ids);
}

export function drawSankeyViewCard(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  doc: Document, snap: EvaluatedSnapshot, theme: ThemePalette, card: Card, hitRegions?: HitRegion[],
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
    g.items.push({ fromId: fc.id, toId: tc.id, mag: norm.mag, color: subsystemAccent(fc.tags) }); g.total += norm.mag;
  }

  const prefRaw = typeof card.metadata?.unit === "string" ? card.metadata.unit.trim() : "";
  const prefUnit = prefRaw ? (parseAnyQuantity(`1 ${prefRaw}`)?.baseUnit ?? prefRaw) : "";
  const [chosenUnit, edges] = pickUnitGroup(groups, prefUnit);
  const emitUnitPill = (label: string, multi: boolean) => {
    if (!label) return;
    const left = drawRightBadge(ctx, vx + vw - 2, vy + 9, multi ? `${label} ▾` : label, theme.pillBg, multi ? theme.accent : theme.inkSecondary, multi ? theme.pillHoverBorder : theme.divider);
    hitRegions?.push({ kind: "sankeyUnit", cardId: card.id, rect: { x: left - 2, y: vy, width: vx + vw - left + 2, height: 18 } });
  };

  ctx.save(); roundRect(ctx, vx, vy, vw, vh, 5); ctx.clip();
  if (edges.length < 2) {
    const byUnit = new Map<string, { items: Array<{ card: Card; mag: number }>; total: number }>();
    for (const c of Object.values(doc.cards)) {
      if (c.muted || c.visual?.type === "view" || !snap.cards[c.id]) continue;
      const best = new Map<string, number>();
      for (const se of Object.values(snap.cards[c.id].symbols)) { const n = normQty(se.value); if (n?.baseUnit) best.set(n.baseUnit, Math.max(best.get(n.baseUnit) ?? 0, n.mag)); }
      for (const [u, mag] of best) { const g = byUnit.get(u) ?? byUnit.set(u, { items: [], total: 0 }).get(u)!; g.items.push({ card: c, mag }); g.total += mag; }
    }
    const [barUnit, rawItems] = pickUnitGroup(byUnit, prefUnit);
    const items = [...rawItems].sort((a, b) => b.mag - a.mag).slice(0, Math.max(1, Math.floor((vh - 20) / 22)));
    emitUnitPill(barUnit, byUnit.size > 1);
    if (!items.length) {
      ctx.font = FONT_SMALL; ctx.fillStyle = theme.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("Connect ≥ 2 flow links to visualize Sankey", vx + vw / 2, vy + vh / 2); ctx.restore(); return;
    }
    const maxMag = Math.max(1e-30, items[0].mag);
    let ry = vy + 22;
    for (const item of items) {
      const valTxt = formatScaledUnit(item.mag, barUnit);
      ctx.font = FONT_MONO_BOLD;
      const lblW = Math.min(vw * 0.42, 92), barX = vx + lblW + 6, barW = Math.max(16, vw - lblW - ctx.measureText(valTxt).width - 16);
      ctx.font = FONT_SMALL; ctx.fillStyle = theme.inkSecondary; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.fillText(truncateToWidth(ctx, item.card.name, lblW), vx + 2, ry + 7);
      drawPill(ctx, barX, ry + 2, barW, 10, 3, theme.gaugeTrack);
      drawPill(ctx, barX, ry + 2, Math.max(4, barW * (item.mag / maxMag)), 10, 3, subsystemAccent(item.card.tags));
      ctx.font = FONT_MONO_BOLD; ctx.fillStyle = theme.ink; ctx.textAlign = "right"; ctx.fillText(valTxt, vx + vw - 2, ry + 7);
      ry += 22;
    }
    ctx.restore(); return;
  }

  emitUnitPill(chosenUnit || "1", groups.size > 1);
  const inSum = new Map<string, number>(), outSum = new Map<string, number>(), nodeIds = new Set<string>();
  for (const e of edges) { nodeIds.add(e.fromId); nodeIds.add(e.toId); outSum.set(e.fromId, (outSum.get(e.fromId) ?? 0) + e.mag); inSum.set(e.toId, (inSum.get(e.toId) ?? 0) + e.mag); }
  const nonEmpty = topoSankeyColumns(nodeIds, edges), nodeMag = (id: string) => Math.max(inSum.get(id) ?? 0, outSum.get(id) ?? 0);
  const plotTop = vy + 22, plotH = Math.max(24, vh - 26), nodeW = 7, gap = 7;
  let scale = Infinity;
  for (const col of nonEmpty) { const tot = col.reduce((s, id) => s + nodeMag(id), 0); if (tot > 0) scale = Math.min(scale, Math.max(12, plotH - gap * Math.max(0, col.length - 1)) / tot); }
  if (!Number.isFinite(scale)) scale = 1;

  const colStep = nonEmpty.length > 1 ? (vw - nodeW - 4) / (nonEmpty.length - 1) : 0;
  const pos = new Map<string, { x: number; y: number; h: number; col: number; outY: number; inY: number }>();
  nonEmpty.forEach((col, ci) => {
    const bary = (id: string) => {
      let sy = 0, sw = 0;
      for (const e of edges) { const p = e.toId === id ? pos.get(e.fromId) : undefined; if (p) { sy += (p.y + p.h * 0.5) * e.mag; sw += e.mag; } }
      return sw > 0 ? sy / sw : 0;
    };
    col.sort((a, b) => (ci > 0 ? bary(a) - bary(b) : 0) || nodeMag(b) - nodeMag(a));
    const colH = col.reduce((s, id) => s + Math.max(6, nodeMag(id) * scale), 0) + gap * Math.max(0, col.length - 1);
    let ny = plotTop + Math.max(0, (plotH - colH) * 0.5);
    for (const id of col) { const nh = Math.max(6, nodeMag(id) * scale); pos.set(id, { x: vx + 2 + ci * colStep, y: ny, h: nh, col: ci, outY: ny, inY: ny }); ny += nh + gap; }
  });

  for (const e of edges) {
    const src = pos.get(e.fromId), dst = pos.get(e.toId);
    if (!src || !dst) continue;
    const rh = Math.max(2, Math.min(e.mag * scale, src.h, dst.h));
    if (src.col >= dst.col) {
      const x0 = src.x + nodeW * 0.5, x1 = dst.x + nodeW * 0.5, arcY = Math.max(vy + 18, Math.min(src.y, dst.y) - 10);
      ctx.save(); ctx.beginPath(); ctx.moveTo(x0, src.y); ctx.quadraticCurveTo((x0 + x1) * 0.5, arcY, x1, dst.y);
      ctx.globalAlpha = 0.55; ctx.strokeStyle = e.color; ctx.lineWidth = Math.min(3, rh); ctx.setLineDash([3, 3]); ctx.stroke(); ctx.restore();
      continue;
    }
    const y0 = src.outY, y1 = dst.inY, x0 = src.x + nodeW, x1 = dst.x, mx = (x0 + x1) * 0.5;
    src.outY = Math.min(src.y + src.h, src.outY + rh); dst.inY = Math.min(dst.y + dst.h, dst.inY + rh);
    ctx.save(); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1); ctx.lineTo(x1, y1 + rh); ctx.bezierCurveTo(mx, y1 + rh, mx, y0 + rh, x0, y0 + rh); ctx.closePath();
    ctx.globalAlpha = 0.28; ctx.fillStyle = e.color; ctx.fill(); ctx.globalAlpha = 0.55; ctx.strokeStyle = e.color; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
  }

  for (const [id, p] of pos) {
    const c = doc.cards[id];
    if (!c) continue;
    drawPill(ctx, p.x, p.y, nodeW, p.h, 2, subsystemAccent(c.tags));
    const isRight = p.col === nonEmpty.length - 1, lx = isRight ? p.x - 5 : p.x + nodeW + 5, midY = p.y + p.h * 0.5;
    const maxLblW = Math.max(24, nonEmpty.length > 3 ? colStep - nodeW - 10 : colStep * 0.42 - 6);
    ctx.textAlign = isRight ? "right" : "left"; ctx.textBaseline = "middle"; ctx.font = FONT_SMALL; ctx.fillStyle = theme.ink;
    ctx.fillText(truncateToWidth(ctx, c.name, maxLblW), lx, p.h >= 22 ? midY - 5 : midY);
    if (p.h >= 22) { ctx.font = FONT_MONO_BOLD; ctx.fillStyle = theme.inkSecondary; ctx.fillText(formatScaledUnit(nodeMag(id), chosenUnit), lx, midY + 7); }
  }
  ctx.restore();
}

export function drawParetoViewCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, res: ParetoResult, t: ThemePalette, activeId?: string | null): void {
  const vx = x + 8, vy = y + 38, vw = Math.max(40, w - 16), vh = Math.max(40, h - 46);
  ctx.save(); drawPill(ctx, vx, vy, vw, vh, 5, t.plotBg); ctx.clip();
  const pts = res.frontier, allPts = [res.baseline, ...pts], dual = Boolean(res.secondarySymbol);
  if (!allPts.length || (res.baseline.totalGates === 0 && !dual)) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Add ≥1 gate or 2 ↓/↑ goals to map trade-offs", vx + vw / 2, vy + vh / 2); ctx.restore(); return; }
  const padL = dual ? 54 : 32, padR = 12, padT = 20, padB = 20, pw = Math.max(10, vw - padL - padR), ph = Math.max(10, vh - padT - padB);
  const objs = allPts.map((p) => p.objectiveValue), ys = dual ? allPts.map((p) => p.secondaryValue ?? 0) : allPts.map((p) => p.worstMarginPct);
  const minR = Math.min(...objs), maxR = Math.max(...objs), padO = Math.max((maxR - minR) * 0.14, Math.abs(minR) * 0.05, 1e-9), minO = minR - padO, maxO = maxR + padO;
  const minYr = Math.min(...ys), maxYr = Math.max(...ys), padY = dual ? Math.max((maxYr - minYr) * 0.14, Math.abs(minYr) * 0.05, 1e-9) : 6;
  const minG = dual ? minYr - padY : Math.min(-25, minYr) - padY, maxG = dual ? maxYr + padY : Math.max(25, maxYr) + padY;
  const sx = (v: number) => vx + padL + ((v - minO) / Math.max(1e-30, maxO - minO)) * pw, sy = (g: number) => vy + padT + (1 - (g - minG) / Math.max(1e-30, maxG - minG)) * ph;
  const pyOf = (p: ParetoResult["baseline"]) => sy(dual ? (p.secondaryValue ?? 0) : p.worstMarginPct);
  ctx.font = `600 9px ${MONO_FAMILY}`; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.textAlign = "right";
  if (!dual) {
    const zY = sy(0); ctx.fillStyle = t.passRowWash; ctx.fillRect(vx + padL, vy + padT, pw, Math.max(0, zY - (vy + padT)));
    ctx.strokeStyle = t.passFg; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(vx + padL, zY); ctx.lineTo(vx + padL + pw, zY); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = t.inkMuted; ctx.fillText("0%", vx + padL - 4, zY);
  } else {
    const su = res.secondaryUnit && res.secondaryUnit !== "1" ? res.secondaryUnit : "";
    const fmtY = (v: number) => su === "s" && Math.abs(maxG) >= 120 ? (Math.abs(maxG) >= 7200 ? `${fmtNum(v / 3600, 3)} h` : `${fmtNum(v / 60, 3)} min`) : su ? formatScaledUnit(v, su) : fmtNum(v, 3);
    ctx.fillText(fmtY(maxG), vx + padL - 4, vy + padT + 4);
    ctx.fillText(fmtY(minG), vx + padL - 4, vy + padT + ph - 4);
  }
  ctx.strokeStyle = t.divider; ctx.strokeRect(vx + padL, vy + padT, pw, ph);
  const sorted = [...pts].sort((a, b) => a.objectiveValue - b.objectiveValue);
  if (sorted.length > 1) { ctx.strokeStyle = t.accent; ctx.lineWidth = 1.8; ctx.beginPath(); sorted.forEach((p, i) => (i === 0 ? ctx.moveTo(sx(p.objectiveValue), pyOf(p)) : ctx.lineTo(sx(p.objectiveValue), pyOf(p)))); ctx.stroke(); }
  const bx = sx(res.baseline.objectiveValue), by = pyOf(res.baseline);
  ctx.fillStyle = t.failFg; ctx.beginPath(); ctx.moveTo(bx, by - 4.5); ctx.lineTo(bx + 4.5, by); ctx.lineTo(bx, by + 4.5); ctx.lineTo(bx - 4.5, by); ctx.closePath(); ctx.fill();
  for (const p of pts) {
    const cx = sx(p.objectiveValue), cy = pyOf(p), isAct = Boolean(activeId && p.id === activeId);
    const col = p.passingGates < p.totalGates ? t.failFg : p.worstMarginPct < 10 ? t.amberFg : t.passFg;
    if (isAct) { ctx.save(); ctx.strokeStyle = t.accent; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.moveTo(cx, vy + padT); ctx.lineTo(cx, vy + padT + ph); ctx.moveTo(vx + padL, cy); ctx.lineTo(vx + padL + pw, cy); ctx.stroke(); ctx.setLineDash([]); ctx.beginPath(); ctx.arc(cx, cy, 7.5, 0, Math.PI * 2); ctx.lineWidth = 1.8; ctx.stroke(); ctx.restore(); }
    ctx.fillStyle = col; ctx.strokeStyle = t.cardBg; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(cx, cy, isAct ? 4.8 : 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  const hdr = dual ? `${res.primaryMaximize ? "↑" : "↓"}${res.objectiveSymbol} vs ${res.secondaryMaximize ? "↑" : "↓"}${res.secondarySymbol} · ${pts.length} trade-offs` : `${res.primaryMaximize ? "↑" : "↓"}${res.objectiveSymbol} vs Worst Margin · ${pts.length} frontier`;
  ctx.font = `600 9px ${MONO_FAMILY}`; ctx.fillStyle = t.inkMuted; ctx.textAlign = "left"; ctx.fillText(fmtNum(minO, 3), vx + padL, vy + vh - 8);
  ctx.textAlign = "center"; ctx.fillText(res.objectiveUnit && res.objectiveUnit !== "1" ? `${res.objectiveSymbol} (${res.objectiveUnit})` : res.objectiveSymbol, vx + padL + pw / 2, vy + vh - 8);
  ctx.textAlign = "right"; ctx.fillText(fmtNum(maxO, 3), vx + padL + pw, vy + vh - 8);
  ctx.textAlign = "left"; ctx.fillStyle = t.inkSecondary; ctx.fillText(truncateToWidth(ctx, hdr, pw), vx + padL, vy + 10);
  ctx.restore();
}

export function drawTornadoViewCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, res: TornadoResult, t: ThemePalette): void {
  const vx = x + 8, vy = y + 38, vw = Math.max(40, w - 16), vh = Math.max(40, h - 46);
  ctx.save(); drawPill(ctx, vx, vy, vw, vh, 5, t.plotBg); ctx.clip();
  if (!res.drivers.length) {
    ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("Add ± uncertainty + gate for 3σ tornado", vx + vw / 2, vy + vh / 2); ctx.restore(); return;
  }
  ctx.font = `600 9px ${MONO_FAMILY}`; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.fillText(truncateToWidth(ctx, `3σ · ${res.gateCardName}: ${res.gateRaw}`, vw - 12), vx + 6, vy + 10);
  const maxRows = Math.max(1, Math.floor((vh - 24) / 26));
  let ry = vy + 24;
  for (const d of res.drivers.slice(0, maxRows)) {
    const swing = `${Math.round(d.varianceSharePct)}% · ${Math.round(d.lowMarginPct)}→${Math.round(d.highMarginPct)}%`;
    ctx.font = FONT_SMALL; ctx.fillStyle = t.ink; ctx.textAlign = "left";
    ctx.fillText(truncateToWidth(ctx, `${d.cardName.split(" ")[0]}.${d.symbol}`, vw * 0.56), vx + 6, ry + 5);
    ctx.font = `600 9px ${MONO_FAMILY}`; ctx.fillStyle = d.lowMarginPct < 0 ? t.failFg : t.amberFg; ctx.textAlign = "right";
    ctx.fillText(swing, vx + vw - 6, ry + 5);
    drawPill(ctx, vx + 6, ry + 13, vw - 12, 6, 3, t.gaugeTrack);
    drawPill(ctx, vx + 6, ry + 13, Math.max(4, (vw - 12) * clamp(d.varianceSharePct / 100, 0.03, 1)), 6, 3, d.lowMarginPct < 0 ? t.failFg : t.amberFg);
    ry += 26;
  }
  ctx.restore();
}
