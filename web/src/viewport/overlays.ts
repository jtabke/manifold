import type { Document, EvaluatedSnapshot, Rect } from "../engine/generated/index.ts";
import { activeTabOf, escapeHtml, type AppState } from "../state.ts";
import { clamp, compactValueText, fmtDisplayValUnit, fmtValUnit, parseAssignSym, splitInlineComment } from "./mathFormat.ts";
import { FONT_KEYCAP, FONT_SANS, FONT_SMALL, MONO_FAMILY, drawPill, getTheme, roundRect, truncateToWidth, type ThemePalette } from "./theme.ts";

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
  ["visual", "Summary / Math", 0, -76], ["explore", "Trade Space", 78, -38], ["compare", "Compare", 78, 38],
  ["draw", "Sketch Tool", 0, 76], ["organize", "Auto-Layout", -78, 38], ["margins", "Margins", -78, -38],
];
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

let overlayEl: HTMLElement | null = null;
let lastOverlayKey = "";

export function syncHtmlOverlay(state: AppState): void {
  const err = state.hoveredError, xray = state.xrayTarget, probe = state.probe;
  if (!err && !xray && !probe) {
    if (overlayEl && lastOverlayKey) { overlayEl.classList.add("hidden"); lastOverlayKey = ""; }
    return;
  }
  if (!overlayEl) {
    overlayEl = document.createElement("div");
    overlayEl.id = "canvas-overlay-pop";
    overlayEl.className = "popover canvas-overlay-pop hidden";
    overlayEl.onpointerdown = (e) => e.stopPropagation();
    document.body.appendChild(overlayEl);
  }
  let key = "", html = "", sx = 0, sy = 0, interactive = false, borderCls = "";
  if (err) {
    key = `e:${err.text}:${Math.round(err.screenX)}:${Math.round(err.screenY)}`;
    sx = err.screenX + 14; sy = err.screenY - 48; borderCls = " is-err";
    html = `<div class="ov-err">! ${escapeHtml(err.text)}</div>`;
  } else if (xray) {
    const card = state.doc.cards[xray.cardId], ce = state.snap.cards[xray.cardId], se = ce?.symbols[xray.symbol];
    if (!card || !ce || !se) { overlayEl.classList.add("hidden"); lastOverlayKey = ""; return; }
    const tab = activeTabOf(card, ce);
    const rawEq = tab?.lines.find((l) => parseAssignSym(l) === xray.symbol)
      ?? (tab?.fidelity.kind === "linked" ? `Linked ← ${state.doc.cards[tab.fidelity.cardId]?.name ?? tab.fidelity.cardId}`
        : tab?.fidelity.kind === "plugin" ? `Plugin: ${tab.fidelity.pluginId}` : xray.symbol);
    const stdUnit = card.model?.symbols[xray.symbol]?.unit || (se.value.kind === "ensemble" ? se.value.unit : "");
    const evalRows = se.value.kind === "ensemble" && se.value.stdDev && se.value.stdDev > 0
      ? [se.formatted, `±3σ = ±${fmtDisplayValUnit(3 * se.value.stdDev, stdUnit)}`] : [se.formatted];
    const rhsIds = new Set<string>(), linkedSyms = new Set<string>(), inputs: string[] = [];
    for (const m of splitInlineComment(rawEq)[0].split(/(?::=|=)/).slice(1).join("=").replace(/"[^"]*"/g, " ").matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
      if (m[1] !== xray.symbol) rhsIds.add(m[1]);
    }
    for (const l of Object.values(state.doc.links)) {
      if (l.muted || l.kind.type !== "flow" || l.to.cardId !== card.id || l.from.anchor !== "symbol") continue;
      const dst = l.to.anchor === "symbol" ? l.to.symbol : l.from.symbol;
      if (rhsIds.size > 0 && !rhsIds.has(dst)) continue;
      const fc = state.doc.cards[l.from.cardId], fse = state.snap.cards[l.from.cardId]?.symbols[l.from.symbol];
      if (fc && fse) { linkedSyms.add(dst); inputs.push(`${dst} ← ${fc.name}.${l.from.symbol} = ${compactValueText(fse.formatted)}`); }
    }
    for (const id of rhsIds) if (!linkedSyms.has(id) && ce.symbols[id]) inputs.push(`${id} = ${compactValueText(ce.symbols[id].formatted)}`);
    sx = (xray.screenX ?? (card.bounds.x + card.bounds.width) * state.camera.zoom + state.camera.x) + 14;
    sy = (xray.screenY ?? (card.bounds.y + 44) * state.camera.zoom + state.camera.y) - 60;
    interactive = true; borderCls = " is-xray";
    key = `x:${xray.cardId}:${xray.symbol}:${se.formatted}:${Math.round(sx)}:${Math.round(sy)}`;
    const sec = (lbl: string, rows: string[]) => `<div class="ov-sec"><div class="ov-lbl">${lbl}</div>${rows.map((r) => `<code class="ov-code">${escapeHtml(r)}</code>`).join("")}</div>`;
    html = `<div class="ov-head"><span>${escapeHtml(`${card.name} · ${xray.symbol}`)}</span></div>${sec("FORMULA", [rawEq])}${sec("EVALUATED", evalRows)}${inputs.length ? sec("UPSTREAM / INPUTS", inputs.slice(0, 5)) : ""}`;
  } else if (probe) {
    const sens = probe.sensitivities ?? [], targetSym = probe.targetSymbol ?? probe.lines[0]?.split("=")[0]?.trim() ?? "";
    const sc = state.worldToScreen(probe.worldX, probe.worldY);
    sx = sc.x + 16; sy = sc.y - 40;
    key = `p:${probe.title}:${probe.lines.join("|")}:${Math.round(sx)}:${Math.round(sy)}`;
    const lineHtml = probe.lines.map((raw) => { const eq = raw.indexOf("="); return `<code class="ov-code">${escapeHtml(eq > 0 ? `${raw.slice(0, eq + 1)} ${compactValueText(raw.slice(eq + 1).trim())}` : compactValueText(raw))}</code>`; }).join("");
    const sensHtml = sens.length ? `<div class="ov-sec"><div class="ov-lbl">SENSITIVITY · ${escapeHtml(targetSym || "output")}</div>${sens.map((s) => `<div class="ov-sens"><span>∂ ${escapeHtml(s.label)}</span><b>${s.elasticity >= 0 ? "+" : ""}${s.elasticity.toFixed(2)}</b></div>`).join("")}</div>` : "";
    html = `<div class="ov-head">${escapeHtml(probe.title)}</div>${lineHtml}${sensHtml}`;
  }
  if (key === lastOverlayKey) return;
  lastOverlayKey = key;
  overlayEl.className = `popover canvas-overlay-pop${borderCls}${interactive ? " is-selectable" : ""}`;
  overlayEl.innerHTML = html;
  overlayEl.style.left = `${clamp(sx, 12, window.innerWidth - 328)}px`;
  overlayEl.style.top = `${clamp(sy, 54, window.innerHeight - 200)}px`;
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
