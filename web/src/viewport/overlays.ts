import type { Document, EvaluatedSnapshot, Rect } from "../engine/generated/index.ts";
import {
  FONT_MONO,
  FONT_SANS,
  FONT_SMALL,
  roundRect,
  truncateToWidth,
  type ShadingLens,
  type ThemePalette,
} from "./theme.ts";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export const PLOT_PAD_L = 42;
export const PLOT_PAD_R = 10;

export interface CardPlotData {
  inputCardId: string;
  inputSymbol: string;
  inputUnit: string;
  outputLabel: string;
  outputUnit?: string;
  isSeries?: boolean;
  xs: number[];
  ys: number[];
  currentX: number;
  minX: number;
  maxX: number;
  limitY?: number;
  limitOp?: "<=" | ">=";
}

export interface PieMenuState {
  screenX: number;
  screenY: number;
  hovered: ShadingLens | null;
}

export interface ProbeHudState {
  worldX: number;
  worldY: number;
  title: string;
  lines: string[];
  sensitivities?: { label: string; elasticity: number }[];
}

export function drawDraftingGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
  t: ThemePalette,
): void {
  const minor = 24 * camera.zoom;
  if (minor < 7) return;
  const major = minor * 5;

  const mx0 = ((camera.x % major) + major) % major;
  const my0 = ((camera.y % major) + major) % major;
  ctx.strokeStyle = t.gridMajor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = mx0; gx < width; gx += major) {
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
  }
  for (let gy = my0; gy < height; gy += major) {
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
  }
  ctx.stroke();

  const ox = ((camera.x % minor) + minor) % minor;
  const oy = ((camera.y % minor) + minor) % minor;
  ctx.fillStyle = t.dotMinor;
  for (let gx = ox; gx < width; gx += minor) {
    for (let gy = oy; gy < height; gy += minor) {
      ctx.fillRect(gx - 0.6, gy - 0.6, 1.3, 1.3);
    }
  }
}

export function drawCardSweepPlot(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  plot: CardPlotData,
  t: ThemePalette,
): void {
  const { x, y, width: w, height: h } = rect;
  ctx.save();
  roundRect(ctx, x, y, w, h, 7);
  ctx.fillStyle = t.plotBg;
  ctx.fill();
  ctx.strokeStyle = t.divider;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = FONT_SMALL;
  ctx.fillStyle = t.inkMuted;
  ctx.textBaseline = "top";
  const titlePrefix = plot.isSeries ? "" : "Sweep: ";
  ctx.fillText(truncateToWidth(ctx, `${titlePrefix}${plot.outputLabel} vs ${plot.inputSymbol}`, w - 82), x + 8, y + 4);
  ctx.textAlign = "right";
  ctx.fillStyle = t.accent;
  ctx.fillText("drag to scrub", x + w - 8, y + 4);
  ctx.textAlign = "left";

  const px0 = x + PLOT_PAD_L, py0 = y + 19;
  const pw = Math.max(24, w - PLOT_PAD_L - PLOT_PAD_R), ph = h - 31;

  const validYs = plot.ys.filter((v) => Number.isFinite(v));
  if (validYs.length < 2) { ctx.restore(); return; }
  let minY = Math.min(...validYs), maxY = Math.max(...validYs);
  if (plot.limitY !== undefined) { minY = Math.min(minY, plot.limitY); maxY = Math.max(maxY, plot.limitY); }
  const padY = Math.max(1e-6, (maxY - minY) * 0.14);
  minY -= padY; maxY += padY;
  const spanX = Math.max(1e-9, plot.maxX - plot.minX), spanY = Math.max(1e-9, maxY - minY);
  const mapX = (vx: number) => px0 + ((vx - plot.minX) / spanX) * pw;
  const mapY = (vy: number) => py0 + ph - ((vy - minY) / spanY) * ph;
  const fmtY = (v: number) => `${Number(v.toPrecision(3))}${plot.outputUnit && plot.outputUnit !== "1" ? ` ${plot.outputUnit}` : ""}`;

  ctx.strokeStyle = t.plotGrid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px0, py0); ctx.lineTo(px0, py0 + ph);
  ctx.moveTo(px0, py0 + ph * 0.5); ctx.lineTo(px0 + pw, py0 + ph * 0.5);
  ctx.stroke();

  ctx.font = '500 9px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
  ctx.fillStyle = t.inkSubtle;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, fmtY(maxY), PLOT_PAD_L - 6), px0 - 4, py0 - 1);
  ctx.textBaseline = "bottom";
  ctx.fillText(truncateToWidth(ctx, fmtY(minY), PLOT_PAD_L - 6), px0 - 4, py0 + ph + 1);
  ctx.textAlign = "left";

  if (plot.limitY !== undefined) {
    const ly = mapY(plot.limitY);
    ctx.fillStyle = t.failRowWash;
    ctx.fillRect(px0, plot.limitOp === "<=" ? py0 : ly, pw, Math.max(0, plot.limitOp === "<=" ? ly - py0 : py0 + ph - ly));
    ctx.strokeStyle = t.failFg;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(px0, ly); ctx.lineTo(px0 + pw, ly); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '600 9px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
    ctx.fillStyle = t.failFg;
    ctx.textAlign = "right";
    ctx.textBaseline = ly - py0 > 11 ? "bottom" : "top";
    ctx.fillText(fmtY(plot.limitY), px0 + pw - 2, ly - py0 > 11 ? ly - 2 : ly + 2);
    ctx.textAlign = "left";
  }

  ctx.beginPath();
  let started = false, lastPx = px0;
  for (let i = 0; i < plot.xs.length; i++) {
    const vy = plot.ys[i];
    if (!Number.isFinite(vy)) continue;
    const cx = mapX(plot.xs[i]), cy = mapY(vy);
    if (!started) { ctx.moveTo(cx, cy); started = true; } else ctx.lineTo(cx, cy);
    lastPx = cx;
  }
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  if (started) {
    ctx.lineTo(lastPx, py0 + ph); ctx.lineTo(px0, py0 + ph); ctx.closePath();
    ctx.fillStyle = "rgba(2, 132, 199, 0.1)";
    ctx.fill();
  }

  const curPx = Math.max(px0, Math.min(px0 + pw, mapX(plot.currentX)));
  ctx.strokeStyle = t.inkMuted; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
  ctx.beginPath(); ctx.moveTo(curPx, py0); ctx.lineTo(curPx, py0 + ph); ctx.stroke();
  ctx.setLineDash([]);

  const idx = Math.min(plot.xs.length - 1, Math.max(0, Math.round(((plot.currentX - plot.minX) / spanX) * (plot.xs.length - 1))));
  const curY = plot.ys[idx];
  if (Number.isFinite(curY)) {
    ctx.beginPath(); ctx.arc(curPx, mapY(curY), 3.8, 0, Math.PI * 2);
    ctx.fillStyle = t.accent; ctx.fill();
    ctx.strokeStyle = t.cardBg; ctx.lineWidth = 1.5; ctx.stroke();
  }

  ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "bottom";
  const uSuffix = plot.inputUnit && plot.inputUnit !== "1" ? ` ${plot.inputUnit}` : "";
  ctx.fillText(`${Number(plot.minX.toPrecision(3))}${uSuffix}`, px0, y + h - 2);
  ctx.textAlign = "right";
  ctx.fillText(`${Number(plot.maxX.toPrecision(3))}${uSuffix}`, px0 + pw, y + h - 2);
  ctx.textAlign = "left";
  ctx.restore();
}

export function drawProbeHud(
  ctx: CanvasRenderingContext2D,
  probe: ProbeHudState,
  screenX: number,
  screenY: number,
  viewW: number,
  viewH: number,
): void {
  const pw = 236;
  const ph = 32 + (probe.lines.length + (probe.sensitivities?.length ?? 0)) * 16;
  const px = Math.max(12, Math.min(viewW - pw - 12, screenX + 16));
  const py = Math.max(54, Math.min(viewH - ph - 58, screenY - ph / 2));

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.24)"; ctx.shadowBlur = 16;
  roundRect(ctx, px, py, pw, ph, 9);
  ctx.fillStyle = "rgba(20, 23, 31, 0.96)"; ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 1; ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.fillStyle = "#ffffff"; ctx.font = FONT_SANS; ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, probe.title, pw - 20), px + 10, py + 8);

  let curY = py + 26;
  ctx.font = FONT_MONO; ctx.fillStyle = "#cbd5e1";
  for (const l of probe.lines) { ctx.fillText(truncateToWidth(ctx, l, pw - 20), px + 10, curY); curY += 16; }

  for (const s of probe.sensitivities ?? []) {
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`∂ ${s.label}`, px + 10, curY);
    const barW = Math.min(70, Math.abs(s.elasticity) * 40);
    ctx.fillStyle = s.elasticity >= 0 ? "#f59e0b" : "#38bdf8";
    ctx.fillRect(px + pw - 10 - barW, curY + 3, barW, 8);
    curY += 16;
  }
  ctx.restore();
}

export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  doc: Document,
  snap: EvaluatedSnapshot,
  selectedIds: Set<string>,
  camera: Camera,
  viewW: number,
  viewH: number,
  t: ThemePalette,
): void {
  const cards = Object.values(doc.cards);
  if (cards.length === 0) return;
  const mw = 168, mh = 104, mx = viewW - mw - 14, my = viewH - mh - 56, pad = 120;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cards) {
    minX = Math.min(minX, c.bounds.x); minY = Math.min(minY, c.bounds.y);
    maxX = Math.max(maxX, c.bounds.x + c.bounds.width); maxY = Math.max(maxY, c.bounds.y + c.bounds.height);
  }
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const scale = Math.min((mw - 12) / Math.max(1, maxX - minX), (mh - 12) / Math.max(1, maxY - minY));
  const ox = mx + 6 - minX * scale, oy = my + 6 - minY * scale;

  ctx.save();
  roundRect(ctx, mx, my, mw, mh, 9);
  ctx.fillStyle = t.cardBg; ctx.globalAlpha = 0.88; ctx.fill();
  ctx.globalAlpha = 1; ctx.strokeStyle = t.cardBorder; ctx.lineWidth = 1; ctx.stroke();
  ctx.clip();

  for (const c of cards) {
    const ce = snap.cards[c.id];
    const fail = ce?.gates.some((g) => !g.pass);
    ctx.fillStyle = selectedIds.has(c.id) ? t.accent : fail ? t.failFg : ce?.gates.length ? t.passFg : t.inkMuted;
    ctx.fillRect(ox + c.bounds.x * scale, oy + c.bounds.y * scale, Math.max(4, c.bounds.width * scale), Math.max(3, c.bounds.height * scale));
  }

  ctx.strokeStyle = t.accent; ctx.lineWidth = 1.1;
  ctx.strokeRect(ox + (-camera.x / camera.zoom) * scale, oy + (-camera.y / camera.zoom) * scale, (viewW / camera.zoom) * scale, (viewH / camera.zoom) * scale);
  ctx.restore();
}

export function drawRadialPieMenu(ctx: CanvasRenderingContext2D, pie: PieMenuState): void {
  const wedges: { lens: ShadingLens; label: string; dx: number; dy: number }[] = [
    { lens: "schematic", label: "Schematic", dx: 0, dy: -64 },
    { lens: "margin", label: "Margin", dx: 82, dy: 0 },
    { lens: "provenance", label: "Provenance", dx: 0, dy: 64 },
    { lens: "time", label: "Time / Axis", dx: -82, dy: 0 },
  ];
  ctx.save();
  ctx.beginPath();
  ctx.arc(pie.screenX, pie.screenY, 18, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20, 23, 31, 0.88)";
  ctx.fill();

  for (const w of wedges) {
    const cx = pie.screenX + w.dx;
    const cy = pie.screenY + w.dy;
    const active = pie.hovered === w.lens;
    const bw = 92;
    const bh = 28;
    roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 14);
    ctx.fillStyle = active ? "#0284c7" : "rgba(20, 23, 31, 0.94)";
    ctx.fill();
    ctx.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,0.18)";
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
