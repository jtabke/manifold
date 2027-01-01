import type { Document, EvaluatedSnapshot, Rect } from "../engine/generated/index.ts";
import { activeTabOf } from "../state.ts";
import { clamp, compactValueText, fmtDisplayValUnit, fmtValUnit, parseAssignSym, splitInlineComment } from "./mathFormat.ts";
import { FONT_KEYCAP, FONT_MONO, FONT_MONO_BOLD, FONT_SANS, FONT_SMALL, MONO_FAMILY, drawPill, getTheme, roundRect, truncateToWidth, type ShadingLens, type ThemePalette } from "./theme.ts";

export interface Camera { x: number; y: number; zoom: number }
export const PLOT_PAD_L = 42, PLOT_PAD_R = 10;

export interface CardPlotData {
  inputCardId: string; inputSymbol: string; inputUnit: string;
  outputLabel: string; outputUnit?: string; isSeries?: boolean;
  xs: number[]; ys: number[]; currentX: number; minX: number; maxX: number;
  limitY?: number; limitOp?: "<=" | ">=";
}
export type PieActionId = "visual" | "explore" | "compare" | "draw" | "organize" | "margins";
export interface PieMenuState { screenX: number; screenY: number; hovered: PieActionId | null }
export const PIE_WEDGES: ReadonlyArray<[PieActionId, string, number, number]> = [
  ["visual", "Visual / Math", 0, -76], ["explore", "Mission Rail", 78, -38], ["compare", "Compare", 78, 38],
  ["draw", "Freehand Draw", 0, 76], ["organize", "Auto-Flow", -78, 38], ["margins", "Margins", -78, -38],
];
let audioCtx: AudioContext | null = null;
export function playGameTone(kind: "pass" | "fail" | "tick"): void {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const t = audioCtx.currentTime, freqs = kind === "pass" ? [523.25, 659.25, 783.99] : kind === "fail" ? [220, 174.6] : [760];
    freqs.forEach((f, idx) => {
      const osc = audioCtx!.createOscillator(), g = audioCtx!.createGain();
      osc.type = kind === "tick" ? "triangle" : "sine"; osc.frequency.setValueAtTime(f, t + idx * 0.045);
      g.gain.setValueAtTime(kind === "tick" ? 0.025 : 0.04, t + idx * 0.045);
      g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.045 + (kind === "tick" ? 0.03 : 0.22));
      osc.connect(g); g.connect(audioCtx!.destination); osc.start(t + idx * 0.045); osc.stop(t + idx * 0.045 + 0.24);
    });
  } catch { /* audio optional */ }
}
export interface ProbeHudState {
  worldX: number; worldY: number; title: string; lines: string[]; targetSymbol?: string;
  sensitivities?: { label: string; elasticity: number }[];
}
export interface HoveredErrorState { text: string; screenX: number; screenY: number }
export interface XrayTargetState { cardId: string; symbol: string; screenX?: number; screenY?: number }

const FONT_AXIS_TICK = `500 9px ${MONO_FAMILY}`, FONT_AXIS_LIMIT = `600 9px ${MONO_FAMILY}`;

function drawAlignedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign, baseline: CanvasTextBaseline): void {
  ctx.textAlign = align; ctx.textBaseline = baseline; ctx.fillText(text, x, y); ctx.textAlign = "left";
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines = 6): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.trim().split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = ctx.measureText(w).width <= maxW ? w : truncateToWidth(ctx, w, maxW);
    if (lines.length >= maxLines - 1) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.length ? lines : [truncateToWidth(ctx, text, maxW)];
}

let gridCache: { key: string; pattern: CanvasPattern | null; major: number } | null = null;

export function drawDraftingGrid(ctx: CanvasRenderingContext2D, width: number, height: number, camera: Camera, t: ThemePalette): void {
  const minor = 24 * camera.zoom;
  if (minor < 7) return;
  const q = Math.round(minor * 2), major = Math.max(5, Math.round((q / 2) * 5)), sub = major / 5;
  const key = `${q}|${t.dotMinor}|${t.gridMajor}`;
  if (!gridCache || gridCache.key !== key) {
    const tile = document.createElement("canvas");
    tile.width = major; tile.height = major;
    const tc = tile.getContext("2d");
    if (tc) {
      tc.strokeStyle = t.gridMajor; tc.lineWidth = 1;
      tc.beginPath(); tc.moveTo(0.5, 0); tc.lineTo(0.5, major); tc.moveTo(0, 0.5); tc.lineTo(major, 0.5); tc.stroke();
      tc.fillStyle = t.dotMinor;
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) tc.fillRect(i * sub - 0.6, j * sub - 0.6, 1.3, 1.3);
    }
    gridCache = { key, pattern: ctx.createPattern(tile, "repeat"), major };
  }
  if (!gridCache.pattern) return;
  const ox = ((camera.x % major) + major) % major, oy = ((camera.y % major) + major) % major;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.fillStyle = gridCache.pattern;
  ctx.fillRect(-ox, -oy, width, height);
  ctx.restore();
}

export function drawCardSweepPlot(ctx: CanvasRenderingContext2D, rect: Rect, plot: CardPlotData, t: ThemePalette): void {
  const { x, y, width: w, height: h } = rect;
  ctx.save();
  drawPill(ctx, x, y, w, h, 7, t.plotBg, t.divider);
  ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, `${plot.isSeries ? "" : "Sweep: "}${plot.outputLabel} vs ${plot.inputSymbol}`, w - 82), x + 8, y + 4);
  ctx.fillStyle = t.accent; drawAlignedText(ctx, "drag to scrub", x + w - 8, y + 4, "right", "top");

  const px0 = x + PLOT_PAD_L, py0 = y + 19, pw = Math.max(24, w - PLOT_PAD_L - PLOT_PAD_R), ph = h - 31;
  const validYs = plot.ys.filter((v) => Number.isFinite(v));
  if (validYs.length < 2) { ctx.restore(); return; }
  let minY = Math.min(...validYs), maxY = Math.max(...validYs);
  if (plot.limitY !== undefined) { minY = Math.min(minY, plot.limitY); maxY = Math.max(maxY, plot.limitY); }
  const rawSpanY = maxY - minY;
  const padY = rawSpanY > 0 ? Math.max(rawSpanY * 0.08, 1e-18) : Math.max(Math.abs(maxY) * 0.05, 1e-18);
  minY -= padY; maxY += padY;
  const spanX = Math.max(plot.maxX - plot.minX, 1e-18), spanY = Math.max(maxY - minY, 1e-18);
  const mapX = (vx: number) => px0 + ((vx - plot.minX) / spanX) * pw;
  const mapY = (vy: number) => py0 + ph - ((vy - minY) / spanY) * ph;
  const fmtY = (v: number) => fmtDisplayValUnit(v, plot.outputUnit ?? "");

  ctx.strokeStyle = t.plotGrid; ctx.lineWidth = 1; ctx.beginPath();
  ctx.moveTo(px0, py0); ctx.lineTo(px0, py0 + ph); ctx.moveTo(px0, py0 + ph * 0.5); ctx.lineTo(px0 + pw, py0 + ph * 0.5);
  ctx.stroke();

  ctx.font = FONT_AXIS_TICK; ctx.fillStyle = t.inkSubtle;
  drawAlignedText(ctx, truncateToWidth(ctx, fmtY(maxY), PLOT_PAD_L - 6), px0 - 4, py0 - 1, "right", "top");
  drawAlignedText(ctx, truncateToWidth(ctx, fmtY(minY), PLOT_PAD_L - 6), px0 - 4, py0 + ph + 1, "right", "bottom");

  if (plot.limitY !== undefined) {
    const ly = mapY(plot.limitY);
    ctx.fillStyle = t.failRowWash;
    ctx.fillRect(px0, plot.limitOp === "<=" ? py0 : ly, pw, Math.max(0, plot.limitOp === "<=" ? ly - py0 : py0 + ph - ly));
    ctx.strokeStyle = t.failFg; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(px0, ly); ctx.lineTo(px0 + pw, ly); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = FONT_AXIS_LIMIT; ctx.fillStyle = t.failFg;
    drawAlignedText(ctx, fmtY(plot.limitY), px0 + pw - 2, ly - py0 > 11 ? ly - 2 : ly + 2, "right", ly - py0 > 11 ? "bottom" : "top");
  }

  ctx.beginPath();
  let started = false, lastPx = px0;
  for (let i = 0; i < plot.xs.length; i++) {
    if (!Number.isFinite(plot.ys[i])) continue;
    const cx = mapX(plot.xs[i]), cy = mapY(plot.ys[i]);
    if (!started) { ctx.moveTo(cx, cy); started = true; } else ctx.lineTo(cx, cy);
    lastPx = cx;
  }
  ctx.strokeStyle = t.accent; ctx.lineWidth = 1.8; ctx.stroke();
  if (started) { ctx.lineTo(lastPx, py0 + ph); ctx.lineTo(px0, py0 + ph); ctx.closePath(); ctx.fillStyle = "rgba(2, 132, 199, 0.1)"; ctx.fill(); }

  const curPx = clamp(mapX(plot.currentX), px0, px0 + pw);
  ctx.strokeStyle = t.inkMuted; ctx.lineWidth = 1; ctx.setLineDash([2, 2]);
  ctx.beginPath(); ctx.moveTo(curPx, py0); ctx.lineTo(curPx, py0 + ph); ctx.stroke(); ctx.setLineDash([]);
  const curY = plot.ys[clamp(Math.round(((plot.currentX - plot.minX) / spanX) * (plot.xs.length - 1)), 0, plot.xs.length - 1)];
  if (Number.isFinite(curY)) {
    ctx.beginPath(); ctx.arc(curPx, mapY(curY), 3.8, 0, Math.PI * 2);
    ctx.fillStyle = t.accent; ctx.fill(); ctx.strokeStyle = t.cardBg; ctx.lineWidth = 1.5; ctx.stroke();
  }

  ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "bottom";
  ctx.fillText(fmtValUnit(plot.minX, plot.inputUnit), px0, y + h - 2);
  drawAlignedText(ctx, fmtValUnit(plot.maxX, plot.inputUnit), px0 + pw, y + h - 2, "right", "bottom");
  ctx.restore();
}

export function drawProbeHud(ctx: CanvasRenderingContext2D, probe: ProbeHudState, screenX: number, screenY: number, viewW: number, viewH: number, theme?: ThemePalette): void {
  const t = theme ?? getTheme("studio-slate").palette, sens = probe.sensitivities ?? [], targetSym = probe.targetSymbol ?? probe.lines[0]?.split("=")[0]?.trim() ?? "";
  const pw = 252, ph = 30 + probe.lines.length * 16 + (sens.length ? 20 + sens.length * 16 : 0), px = clamp(screenX + 16, 12, viewW - pw - 12), py = clamp(screenY - ph / 2, 54, viewH - ph - 58);
  ctx.save(); ctx.shadowColor = t.cardShadow; ctx.shadowBlur = 16; drawPill(ctx, px, py, pw, ph, 9, t.cardBg, t.cardBorder, 1.1); ctx.shadowBlur = 0;
  ctx.fillStyle = t.ink; ctx.font = FONT_SANS; ctx.textBaseline = "top"; ctx.fillText(truncateToWidth(ctx, probe.title, pw - 20), px + 10, py + 8);
  let curY = py + 26; ctx.font = FONT_MONO; ctx.fillStyle = t.inkSecondary;
  for (const raw of probe.lines) { const eq = raw.indexOf("="); ctx.fillText(truncateToWidth(ctx, eq > 0 ? `${raw.slice(0, eq + 1)} ${compactValueText(raw.slice(eq + 1).trim())}` : compactValueText(raw), pw - 20), px + 10, curY); curY += 16; }
  if (sens.length) {
    ctx.strokeStyle = t.divider; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px + 10, curY + 2); ctx.lineTo(px + pw - 10, curY + 2); ctx.stroke();
    ctx.font = FONT_KEYCAP; ctx.fillStyle = t.inkSubtle; ctx.fillText(truncateToWidth(ctx, `SENSITIVITY · ${targetSym || "output"}`, pw - 20), px + 10, (curY += 6)); curY += 14;
    for (const s of sens) {
      const eStr = `${s.elasticity >= 0 ? "+" : ""}${s.elasticity.toFixed(2)}`; ctx.font = FONT_MONO_BOLD;
      const eW = ctx.measureText(eStr).width, barW = Math.min(54, Math.abs(s.elasticity) * 28);
      ctx.fillStyle = s.elasticity >= 0 ? t.amberFg : t.accent; drawAlignedText(ctx, eStr, px + pw - 10, curY + 1, "right", "top");
      ctx.fillRect(px + pw - 14 - eW - barW, curY + 3, barW, 7); ctx.font = FONT_MONO; ctx.fillStyle = t.inkMuted;
      ctx.fillText(truncateToWidth(ctx, `∂ ${s.label}`, Math.max(40, pw - 28 - eW - barW)), px + 10, curY); curY += 16;
    }
  }
  ctx.restore();
}

export function drawErrorTooltip(ctx: CanvasRenderingContext2D, err: HoveredErrorState, viewW: number, viewH: number, t: ThemePalette): void {
  ctx.save(); ctx.font = FONT_MONO;
  const maxW = Math.min(340, viewW - 32), lines = wrapTextLines(ctx, `! ${err.text}`, maxW - 20, 6);
  const pw = Math.min(maxW, Math.max(120, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20)), ph = 14 + lines.length * 15;
  const px = clamp(err.screenX + 14, 12, viewW - pw - 12);
  const py = err.screenY - ph - 12 >= 54 ? err.screenY - ph - 12 : clamp(err.screenY + 18, 54, viewH - ph - 58);
  ctx.shadowColor = t.cardShadow; ctx.shadowBlur = 14;
  drawPill(ctx, px, py, pw, ph, 8, t.cardBg, t.failFg, 1.15);
  ctx.shadowBlur = 0; ctx.textBaseline = "top";
  lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? t.failFg : t.ink; ctx.fillText(l, px + 10, py + 7 + i * 15); });
  ctx.restore();
}

export function drawXrayPopover(
  ctx: CanvasRenderingContext2D, target: XrayTargetState, doc: Document, snap: EvaluatedSnapshot,
  viewW: number, viewH: number, t: ThemePalette, camera?: Camera,
): void {
  const card = doc.cards[target.cardId], ce = snap.cards[target.cardId], se = ce?.symbols[target.symbol];
  if (!card || !ce || !se) return;
  const tab = activeTabOf(card, ce);
  const rawEq = tab?.lines.find((l) => parseAssignSym(l) === target.symbol)
    ?? (tab?.fidelity.kind === "linked" ? `Linked ← ${doc.cards[tab.fidelity.cardId]?.name ?? tab.fidelity.cardId}`
      : tab?.fidelity.kind === "plugin" ? `Plugin: ${tab.fidelity.pluginId}` : target.symbol);
  const pw = Math.min(312, viewW - 24), innerW = pw - 20;
  ctx.save(); ctx.font = FONT_MONO;
  const eqLines = wrapTextLines(ctx, rawEq, innerW, 4);
  const stdUnit = card.model?.symbols[target.symbol]?.unit || (se.value.kind === "ensemble" ? se.value.unit : "");
  const evalLines = se.value.kind === "ensemble" && se.value.stdDev && se.value.stdDev > 0
    ? [se.formatted, `±3σ = ±${fmtDisplayValUnit(3 * se.value.stdDev, stdUnit)}`] : [se.formatted];

  const rhsIds = new Set<string>(), linkedSyms = new Set<string>(), inputs: string[] = [];
  for (const m of splitInlineComment(rawEq)[0].split(/(?::=|=)/).slice(1).join("=").replace(/"[^"]*"/g, " ").matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
    if (m[1] !== target.symbol) rhsIds.add(m[1]);
  }
  for (const l of Object.values(doc.links)) {
    if (l.muted || l.kind.type !== "flow" || l.to.cardId !== card.id || l.from.anchor !== "symbol") continue;
    const dst = l.to.anchor === "symbol" ? l.to.symbol : l.from.symbol;
    if (rhsIds.size > 0 && !rhsIds.has(dst)) continue;
    const fc = doc.cards[l.from.cardId], fse = snap.cards[l.from.cardId]?.symbols[l.from.symbol];
    if (fc && fse) { linkedSyms.add(dst); inputs.push(`${dst} ← ${fc.name}.${l.from.symbol} = ${compactValueText(fse.formatted)}`); }
  }
  for (const id of rhsIds) if (!linkedSyms.has(id) && ce.symbols[id]) inputs.push(`${id} = ${compactValueText(ce.symbols[id].formatted)}`);
  const shown = inputs.slice(0, 5);
  const ph = 74 + (eqLines.length + evalLines.length) * 15 + (shown.length ? 22 + shown.length * 15 : 0);
  const sx = target.screenX ?? (camera ? (card.bounds.x + card.bounds.width) * camera.zoom + camera.x : viewW * 0.5);
  const sy = target.screenY ?? (camera ? (card.bounds.y + 44) * camera.zoom + camera.y : viewH * 0.5);
  const px = clamp(sx + 14, 12, viewW - pw - 12), py = clamp(sy - ph / 2, 54, viewH - ph - 58);

  ctx.shadowColor = t.cardShadow; ctx.shadowBlur = 18;
  drawPill(ctx, px, py, pw, ph, 9, t.cardBg, t.accent, 1.2);
  ctx.shadowBlur = 0; ctx.font = FONT_SANS; ctx.fillStyle = t.ink; ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, `${card.name} · ${target.symbol}`, innerW), px + 10, py + 9);
  let curY = py + 28;
  const drawSec = (label: string, rows: string[], color: string) => {
    ctx.strokeStyle = t.divider; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px + 10, curY); ctx.lineTo(px + pw - 10, curY); ctx.stroke();
    ctx.font = FONT_KEYCAP; ctx.fillStyle = t.inkSubtle; ctx.fillText(label, px + 10, (curY += 6));
    ctx.font = FONT_MONO; ctx.fillStyle = color; curY += 13;
    for (const r of rows) { ctx.fillText(truncateToWidth(ctx, r, innerW), px + 10, curY); curY += 15; }
    curY += 3;
  };
  drawSec("FORMULA", eqLines, t.inkSecondary);
  drawSec("EVALUATED", evalLines, t.ink);
  if (shown.length) drawSec("UPSTREAM / INPUTS", shown, t.inkMuted);
  ctx.restore();
}

export function drawMinimap(ctx: CanvasRenderingContext2D, doc: Document, snap: EvaluatedSnapshot, selectedIds: Set<string>, camera: Camera, viewW: number, viewH: number, t: ThemePalette): void {
  const cards = Object.values(doc.cards); if (!cards.length) return;
  const mw = 168, mh = 104, mx = viewW - mw - 14, my = viewH - mh - 56, pad = 120;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cards) { minX = Math.min(minX, c.bounds.x); minY = Math.min(minY, c.bounds.y); maxX = Math.max(maxX, c.bounds.x + c.bounds.width); maxY = Math.max(maxY, c.bounds.y + c.bounds.height); }
  const scale = Math.min((mw - 12) / Math.max(1, maxX - minX + pad * 2), (mh - 12) / Math.max(1, maxY - minY + pad * 2));
  const ox = mx + 6 - (minX - pad) * scale, oy = my + 6 - (minY - pad) * scale;
  ctx.save(); roundRect(ctx, mx, my, mw, mh, 9); ctx.fillStyle = t.cardBg; ctx.globalAlpha = 0.88; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = t.cardBorder; ctx.lineWidth = 1; ctx.stroke(); ctx.clip();
  for (const c of cards) {
    const ce = snap.cards[c.id]; ctx.fillStyle = selectedIds.has(c.id) ? t.accent : ce?.gates.some((g) => !g.pass) ? t.failFg : ce?.gates.length ? t.passFg : t.inkMuted;
    ctx.fillRect(ox + c.bounds.x * scale, oy + c.bounds.y * scale, Math.max(4, c.bounds.width * scale), Math.max(3, c.bounds.height * scale));
  }
  ctx.strokeStyle = t.accent; ctx.lineWidth = 1.1; ctx.strokeRect(ox + (-camera.x / camera.zoom) * scale, oy + (-camera.y / camera.zoom) * scale, (viewW / camera.zoom) * scale, (viewH / camera.zoom) * scale); ctx.restore();
}

export function drawRadialPieMenu(ctx: CanvasRenderingContext2D, pie: PieMenuState, theme?: ThemePalette): void {
  const t = theme ?? getTheme("studio-slate").palette; ctx.save();
  ctx.beginPath(); ctx.arc(pie.screenX, pie.screenY, 96, 0, Math.PI * 2); ctx.strokeStyle = t.accent; ctx.globalAlpha = 0.22; ctx.lineWidth = 1.2; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
  ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(pie.screenX, pie.screenY, 18, 0, Math.PI * 2); ctx.fillStyle = t.cardBg; ctx.fill(); ctx.strokeStyle = t.accent; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.font = FONT_KEYCAP; ctx.fillStyle = t.accent; drawAlignedText(ctx, "Q", pie.screenX, pie.screenY + 0.5, "center", "middle"); ctx.font = FONT_SANS;
  for (const [id, label, dx, dy] of PIE_WEDGES) {
    const cx = pie.screenX + dx, cy = pie.screenY + dy, active = pie.hovered === id;
    if (active) { ctx.save(); ctx.shadowColor = t.accent; ctx.shadowBlur = 14; drawPill(ctx, cx - 50, cy - 14, 100, 28, 14, t.accent, t.accent, 1.4); ctx.restore(); }
    else drawPill(ctx, cx - 50, cy - 14, 100, 28, 14, t.cardBg, t.cardBorder, 1.1);
    ctx.fillStyle = active ? t.cardBg : t.ink; drawAlignedText(ctx, label, cx, cy, "center", "middle");
  }
  ctx.restore();
}
