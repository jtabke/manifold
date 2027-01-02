import type { Card, CardEval, Document, EvaluatedSketchHandle, EvaluatedSnapshot, ImpactGraph, LinkEval, Point2D, Rect, SketchMark, SymbolEval, Tab } from "../engine/generated/index.ts";
import { activeTabOf, effectiveActiveCount, ERR_LINK_STATUS, hiddenByCollapsedParent, parseAssignSym, type BlueprintTemplate, type CachedViewMap, type CachedViewMap3D, type CachedViewPareto, type CachedViewTornado, type DraftInkState, type KnobEnvelope } from "../state.ts";
import { compactValueText, drawEquationText, drawFormattedMath, drawTelemetryValue, extractFreeRhsVars, fmtNum, formatScaledUnit, measureTelemetryValue, parseAnyQuantity, parseScrubLiteral } from "./mathFormat.ts";
import { drawCardSweepPlot, drawDraftingGrid, drawErrorTooltip, drawMinimap, drawProbeHud, drawRadialPieMenu, drawXrayPopover, type Camera, type CardPlotData, type HoveredErrorState, type PieMenuState, type ProbeHudState, type XrayTargetState } from "./overlays.ts";
import { computeSubsystemHulls, drawArrowhead, drawCardSemanticPlate, drawRoundedPolyline, drawSubsystemFlowBundles, drawSubsystemHull, segmentIntersectsRect } from "./semanticZoom.ts";
import { FONT_KEYCAP, FONT_LINK_PILL, FONT_MONO_BOLD, FONT_MONO_SEMIBOLD, FONT_SANS, FONT_SMALL, FONT_SMALL_BOLD, MONO_FAMILY, drawGateGradeTick, drawPill, drawRightBadge, drawTextPill, getTheme, roundRect, subsystemAccent, subsystemCode, truncateToWidth, type ShadingLens, type ThemeId, type ThemeMode, type ThemePalette } from "./theme.ts";
import { drawMap2DCrosshair, drawMap2DProposal, drawMap2DSoleHatch, drawMap3DVolume, drawParetoViewCard, drawSankeyViewCard, drawTornadoViewCard } from "./viewCards.ts";

export type { Camera, CardPlotData, HoveredErrorState, PieMenuState, ProbeHudState, ShadingLens, ThemeId, ThemeMode, XrayTargetState };

export interface HitRegion {
  kind:
    | "title" | "count" | "tab" | "addTab" | "line" | "addLine" | "scrub" | "gate"
    | "outHandle" | "inHandle" | "resize" | "link" | "plot" | "map2d" | "map3d" | "mapAxes" | "subsystem" | "subsystemHeader" | "bundle" | "csvBadge"
    | "errorRow" | "valueXray" | "runPlugin" | "sankeyUnit" | "extrude" | "toggleFx" | "unitPip" | "artboardFocus" | "artboardFork" | "sketchHandle" | "mapWall";
  cardId: string; subsystemTag?: string; bundleKey?: string; linkIds?: string[]; gateIndex?: number;
  tabId?: string; linkId?: string; lineIndex?: number; symbol?: string; text?: string; handle?: EvaluatedSketchHandle; rect: Rect;
}

export interface DraftLinkState {
  fromCardId: string; fromSymbol: string; startWorld: Point2D; cursorWorld: Point2D;
  snappedTarget?: { cardId: string; symbol: string; point: Point2D } | null; sourceUnit?: string;
  compatibleKeys?: Set<string>; incompatibleMap?: Map<string, string>;
  mismatchTarget?: { cardId: string; symbol: string; unit: string; point: Point2D } | null;
}

export interface GrabAxisState { axis: "none" | "x" | "y"; originWorld: Point2D }
export interface AlignGuides { x?: number; y?: number }

export interface RenderState {
  doc: Document; snap: EvaluatedSnapshot; baselineSnap: EvaluatedSnapshot | null;
  deltaAlpha?: number; nowMs?: number; isDragging?: boolean; dragGhosts?: Rect[] | null;
  proposalPreviewActive?: boolean; proposalGhostRects?: Rect[]; proposalGhostLinks?: Array<{ from: Point2D; to: Point2D }>;
  camera: Camera; theme: ThemeMode; selectedCardIds: Set<string>; selectedLinkId: string | null;
  hoveredCardId: string | null; hoveredSubsystemTag?: string | null; hoveredBundleKey?: string | null;
  selectedBundleLinkIds?: string[] | null; gateFlipRipples?: Map<string, { startMs: number; pass: boolean }>;
  shadowPrices?: Map<string, number> | null; failingLevers?: Map<string, "up" | "down">; knobEnvelopes?: Map<string, KnobEnvelope>; previewMutedCards?: Set<string> | null;
  impact: ImpactGraph | null; activeTag: string | null; globalPlanes: [boolean, boolean, boolean];
  lens: ShadingLens; blinkActive: boolean; marquee: Rect | null; draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null; alignGuides: AlignGuides | null; proposalCardIds: Set<string>;
  cardPlots: Map<string, CardPlotData>; plotCursorX?: Map<string, number>; pieMenu: PieMenuState | null;
  probe: ProbeHudState | null; scrubLabel: string | null; imageCache: Map<string, HTMLImageElement>;
  viewMapCache?: Map<string, CachedViewMap>; viewMap3DCache?: Map<string, CachedViewMap3D>;
  viewParetoCache?: Map<string, CachedViewPareto>; viewTornadoCache?: Map<string, CachedViewTornado>;
  proposalMap2DPoints?: Map<string, { x: number; y: number }>; proposalMap3DPoints?: Map<string, { x: number; y: number; z: number }>;
  map2dCursors?: Map<string, { x: number; y: number }>; map3dAngles?: Map<string, { yaw: number; pitch: number }>;
  benchResiduals?: Map<string, Array<{ symbol: string; errorPct: number }>>; showMinimap?: boolean;
  collapsedParents?: Set<string>; activeBlueprint?: BlueprintTemplate | null; blueprintCursor?: Point2D | null;
  cropCardId?: string | null; cropDragRect?: Rect | null; activeSeqStepIndex?: number | null; activeSeqStepCaseId?: string | null;
  hoveredError?: HoveredErrorState | null; xrayTarget?: XrayTargetState | null; draftInk?: DraftInkState | null;
  visualMode?: boolean; expandedMathCards?: Set<string>;
  conceptBoardMode?: boolean; conceptSnapshots?: Map<string, EvaluatedSnapshot>; hideSharedRefs?: boolean;
  editingSketchCardId?: string | null; xrayModifierGroupId?: string | null;
  liftedGate?: { cardId: string; gateKey: string; raw: string } | null;
  hoveredMapWall?: { cardId: string; gateIndex: number } | null; hoveredGateRow?: { cardId: string; lineIndex: number } | null;
}

interface PortAnchors { out: Map<string, Point2D>; in: Map<string, Point2D> }

const lineErrorOf = (ce: CardEval | undefined, line: string, i: number): string => {
  const sym = parseAssignSym(line);
  return ce?.errors[i] || (sym ? ce?.symbols[sym]?.error : "") || "";
};

function extraCardSymbolRows(tab: Tab, ce: CardEval | undefined, definedSyms: Set<string>): Array<[string, SymbolEval]> {
  if (!ce) return [];
  if (tab.fidelity.kind === "linked" && tab.lines.length === 0) return Object.entries(ce.symbols);
  if (tab.fidelity.kind === "plugin") return Object.entries(ce.symbols).filter(([k, v]) => !definedSyms.has(k) && (v.value.kind === "scalar" || v.value.kind === "ensemble"));
  return [];
}

function drawTinyLock(ctx: CanvasRenderingContext2D, lx: number, midY: number, color: string): void {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.15;
  ctx.beginPath(); ctx.arc(lx + 4, midY - 2, 2.2, Math.PI, 0); ctx.stroke();
  roundRect(ctx, lx + 1.2, midY - 1.5, 5.6, 5, 1.1); ctx.stroke(); ctx.restore();
}

function drawRowSocket(ctx: CanvasRenderingContext2D, x: number, y: number, cardId: string, sym: string, dl: DraftLinkState | null, t: ThemePalette, hollowAmber: boolean): void {
  const key = `${cardId}:${sym}`;
  if (dl && cardId !== dl.fromCardId && dl.compatibleKeys?.has(key)) {
    ctx.save(); ctx.globalAlpha *= 0.45; drawPortSocket(ctx, x, y, 7, "transparent", t.passFg, 1.4); ctx.restore();
    drawPortSocket(ctx, x, y, 4, t.cardBg, t.passFg, 1.6);
  } else if (dl && cardId !== dl.fromCardId && dl.incompatibleMap?.has(key)) {
    ctx.save(); ctx.globalAlpha *= 0.22; drawPortSocket(ctx, x, y, 4, t.cardBg, t.inkMuted, 1.2); ctx.restore();
  } else if (hollowAmber) drawPortSocket(ctx, x, y, 4.1, t.cardBg, t.amberFg, 1.7);
  else drawPortSocket(ctx, x, y, 4, t.cardBg, t.inkMuted, 1.2);
}

const drawDivider = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color: string) => {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
};

const drawCardShell = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, elevated: boolean, t: ThemePalette) => {
  if (!elevated) { drawPill(ctx, x, y, w, h, r, fill); return; }
  ctx.save(); ctx.shadowColor = t.cardShadow; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
  drawPill(ctx, x, y, w, h, r, fill); ctx.restore();
};

const drawPortSocket = (ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string, stroke: string, lw: number) => {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke();
};

function drawCornerReticle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  const pad = 4, arm = 7, cr = r + pad, lx = x - pad, rx = x + w + pad, ty = y - pad, by = y + h + pad;
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[lx, ty, 1, 1], [rx, ty, -1, 1], [lx, by, 1, -1], [rx, by, -1, -1]]) {
    ctx.moveTo(cx, cy + dy * (cr + arm)); ctx.lineTo(cx, cy + dy * cr); ctx.quadraticCurveTo(cx, cy, cx + dx * cr, cy); ctx.lineTo(cx + dx * (cr + arm), cy);
  }
  ctx.stroke(); ctx.restore();
}

const drawDashedGuide = (ctx: CanvasRenderingContext2D, color: string, width: number, dash: [number, number], lines: Array<[number, number, number, number]>) => {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
  for (const [x1, y1, x2, y2] of lines) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
  ctx.stroke(); ctx.restore();
};

const drawBoxOverlay = (ctx: CanvasRenderingContext2D, r: Rect, fill: string, stroke: string, lw: number, dash?: [number, number]) => {
  ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = lw; if (dash) ctx.setLineDash(dash);
  ctx.fillRect(r.x, r.y, r.width, r.height); ctx.strokeRect(r.x, r.y, r.width, r.height); if (dash) ctx.setLineDash([]);
};

const drawDeltaBadge = (ctx: CanvasRenderingContext2D, rightX: number, midY: number, text: string, bg: string, fg: string, alpha: number, border?: string): number => {
  ctx.save(); ctx.globalAlpha *= alpha; const left = drawRightBadge(ctx, rightX, midY, text, bg, fg, border) - 3; ctx.restore(); return left;
};

function cardFrameStyle(
  t: ThemePalette, opts: { isSelected: boolean; lens: ShadingLens; blinkChanged: boolean; isUpstream: boolean; isDownstream: boolean },
  hasFail: boolean, worstMargin: number | null,
): { border: string; lineWidth: number; alpha: number } {
  if (opts.isSelected) return { border: t.cardSelectedBorder, lineWidth: 1.5, alpha: 1 };
  if (opts.lens === "margin" && worstMargin !== null) {
    return hasFail || worstMargin < 0 ? { border: t.failFg, lineWidth: 2.0, alpha: 1 }
      : worstMargin < 15 ? { border: t.amberFg, lineWidth: 1.8, alpha: 1 } : { border: t.passFg, lineWidth: 1.6, alpha: 1 };
  }
  if (opts.blinkChanged) return { border: t.accent, lineWidth: 1.4, alpha: 0.72 };
  if (hasFail) return { border: t.failFg, lineWidth: 1.15, alpha: 0.45 };
  if (opts.isUpstream || opts.isDownstream) return { border: t.accent, lineWidth: 1.2, alpha: 0.55 };
  return { border: t.cardBorder, lineWidth: 1, alpha: 1 };
}

export function axisSeriesToPlotData(card: Card | undefined, ce: CardEval | undefined, cursorX?: number): CardPlotData | undefined {
  if (!ce) return undefined;
  for (const [sym, se] of Object.entries(ce.symbols)) {
    if (se.value.kind !== "axisSeries" || se.value.xValues.length < 2 || se.value.values.length < 2) continue;
    const { xValues: xs, values: ys } = se.value;
    let limitY: number | undefined, limitOp: "<=" | ">=" | undefined;
    const tab = activeTabOf(card, ce), symStem = sym.toLowerCase();
    for (const g of ce.gates) {
      const raw = tab?.lines[g.lineIndex] ?? g.raw, gm = raw.match(/(<=|>=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)/);
      if (gm && (raw.slice(0, raw.indexOf(gm[1])).toLowerCase().includes(symStem) || ce.gates.length === 1)) { limitOp = gm[1] as "<=" | ">="; limitY = Number(gm[2]); break; }
    }
    return {
      inputCardId: ce.cardId, inputSymbol: se.value.axis || "x", inputUnit: se.value.xUnit ?? "",
      outputLabel: se.value.label || sym, outputUnit: se.value.unit ?? "", isSeries: true,
      xs, ys, currentX: cursorX !== undefined ? cursorX : xs[xs.length - 1], minX: xs[0], maxX: xs[xs.length - 1], limitY, limitOp,
    };
  }
  return undefined;
}

function isInstrumentCard(card: Card, ce: CardEval | undefined, visualMode?: boolean, expanded?: Set<string>): boolean {
  if (!visualMode || expanded?.has(card.id) || !card.model || card.visual?.type === "view") return false;
  if (ce?.status.state === "error" || (ce && (Object.keys(ce.errors).length > 0 || Object.values(ce.symbols).some((s) => Boolean(s.error))))) return false;
  const tab = activeTabOf(card, ce);
  return Boolean(tab && tab.fidelity.kind === "equations" && tab.lines.length > 0);
}

export function computeCardHeight(card: Card, ce: CardEval | undefined, hasPlot = false, visualMode?: boolean, expanded?: Set<string>): number {
  if (card.visual?.type === "sketch" && !card.model) return Math.max(24, card.bounds.height);
  let h = 42;
  const hasAxis = Boolean(axisSeriesToPlotData(card, ce));
  if (card.model && card.visual?.type !== "view") {
    const tab = activeTabOf(card, ce);
    if (card.model.tabs.length > 1) h += 24;
    if (ce?.status.state === "error") h += 22;
    if (tab) {
      if (isInstrumentCard(card, ce, visualMode, expanded)) {
        const gateSet = new Set(ce?.gates.map((g) => g.lineIndex) ?? []);
        let visRows = 0;
        for (let i = 0; i < tab.lines.length; i++) {
          const sym = parseAssignSym(tab.lines[i]), isSac = sym ? card.model.symbols[sym]?.lock === "sacred" : false;
          if (gateSet.has(i) || (Boolean(parseScrubLiteral(tab.lines[i])) && !isSac)) visRows++;
        }
        h += 54 + visRows * 25 + (ce?.gates.length ?? 0) * 10 + 14;
      } else {
        if (tab.fidelity.kind === "linked" && tab.lines.length === 0) h += 18;
        let errRows = 0;
        const definedSyms = new Set<string>();
        for (let i = 0; i < tab.lines.length; i++) {
          const s = parseAssignSym(tab.lines[i]); if (s) definedSyms.add(s);
          if (lineErrorOf(ce, tab.lines[i], i)) errRows++;
        }
        h += (tab.lines.length + extraCardSymbolRows(tab, ce, definedSyms).length) * 25 + (ce?.gates.length ?? 0) * 10 + errRows * 18 + 16;
      }
    }
    if (!hasPlot && !hasAxis && ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot || hasAxis) h += 96;
  return Math.max(card.bounds.height, h);
}

function drawSignalPulse(ctx: CanvasRenderingContext2D, pipeColor: string, ink: string, lod: 0 | 1 | 2, zoom: number, nowMs: number): void {
  const s = lod === 0 ? 1 : 1 / zoom;
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.globalAlpha = 0.14; ctx.strokeStyle = pipeColor; ctx.lineWidth = 5.05 * s; ctx.stroke();
  ctx.globalAlpha = 0.9; ctx.lineWidth = 1.85 * s; ctx.stroke();
  ctx.globalAlpha = 0.85; ctx.strokeStyle = ink; ctx.lineWidth = 1.45 * s;
  ctx.setLineDash([2.5, 18]); ctx.lineDashOffset = -(nowMs * 0.026); ctx.stroke(); ctx.restore();
}

/** Immediate-mode Canvas2D scene graph renderer. */
export function renderCanvas(ctx: CanvasRenderingContext2D, width: number, height: number, state: RenderState): HitRegion[] {
  const { doc, snap, camera } = state, theme = getTheme(state.theme).palette, hitRegions: HitRegion[] = [];
  ctx.save();
  if (!state.hideSharedRefs) {
    ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, width, height);
    drawDraftingGrid(ctx, width, height, camera, theme);
    if (getTheme(state.theme).polarity === "dark") {
      const vig = ctx.createRadialGradient(width * 0.5, height * 0.48, Math.min(width, height) * 0.25, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
      vig.addColorStop(0, "rgba(56, 189, 248, 0.035)"); vig.addColorStop(1, "rgba(0, 0, 0, 0.28)");
      ctx.fillStyle = vig; ctx.fillRect(0, 0, width, height);
    }
  }
  ctx.translate(camera.x, camera.y); ctx.scale(camera.zoom, camera.zoom);
  if (state.conceptBoardMode && doc.cases.length > 1 && state.conceptSnapshots?.size) {
    const cards = Object.values(doc.cards).filter((c) => !c.muted);
    const sharedRefs = cards.filter((c) => !c.model && c.visual?.type === "sketch" && !snap.cards[c.id]?.sketch);
    const sysCards = cards.filter((c) => !sharedRefs.includes(c));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of sysCards) { minX = Math.min(minX, c.bounds.x); minY = Math.min(minY, c.bounds.y); maxX = Math.max(maxX, c.bounds.x + c.bounds.width); maxY = Math.max(maxY, c.bounds.y + computeCardHeight(c, snap.cards[c.id], false, state.visualMode, state.expandedMathCards)); }
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 680; maxY = 420; }
    const bw = Math.max(760, maxX - minX + 80), bh = Math.max(540, maxY - minY + 142), gap = 72;
    const cols = Math.min(2, doc.cases.length), activeId = snap.activeCases[0] ?? doc.cases[0]?.id;
    const boardW = cols * bw + (cols - 1) * gap;
    if (sharedRefs.length) {
      const refW = sharedRefs.reduce((s, c) => s + c.bounds.width + 24, -24);
      let rx = (boardW - refW) / 2;
      for (const sc of sharedRefs) {
        if (sc.visual?.type === "sketch") drawSketchMarks(ctx, sc.visual.marks, rx, -sc.bounds.height - 24, sc.bounds.width, sc.bounds.height);
        rx += sc.bounds.width + 24;
      }
    }
    // Discover primary rollup symbol for proportional bars across all concept artboards
    let bSym = "", bUnit = "";
    for (const c of cards) for (const [s, m] of Object.entries(c.model?.symbols ?? {})) if (m.rollup) { const v = snap.cards[c.id]?.symbols[s]?.value; if (v && (v.kind === "scalar" || v.kind === "ensemble") && v.unit && v.unit !== "1") { bSym = s; bUnit = v.unit; break; } }
    const totals = doc.cases.map((k) => { const sn = state.conceptSnapshots!.get(k.id) ?? snap; return cards.reduce((sum, c) => { if (!c.model || k.mutedCards.includes(c.id)) return sum; const v = sn.cards[c.id]?.symbols[bSym]?.value; const n = v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : 0; return sum + (Number.isFinite(n) && n > 0 && v && "unit" in v && v.unit === bUnit ? n : 0); }, 0); });
    const maxTot = Math.max(1e-12, ...totals);
    const baseSnap = state.conceptSnapshots!.get(doc.cases[0].id) ?? snap;
    doc.cases.forEach((k, idx) => {
      const bx = (idx % cols) * (bw + gap), by = Math.floor(idx / cols) * (bh + gap), isAct = k.id === activeId;
      const sn = state.conceptSnapshots!.get(k.id) ?? snap, ok = sn.passingGates >= sn.totalGates;
      drawCardShell(ctx, bx, by, bw, bh, 14, theme.cardBg, true, theme);
      roundRect(ctx, bx, by, bw, bh, 14); ctx.strokeStyle = isAct ? theme.cardSelectedBorder : !ok ? theme.failFg : theme.cardBorder; ctx.lineWidth = isAct ? 2.4 : 1.3; ctx.stroke();
      // Artboard header + active architecture stack subtitle
      ctx.font = `700 15px "Inter Variable", system-ui, sans-serif`; ctx.fillStyle = theme.ink; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.fillText(k.name, bx + 18, by + 22);
      const stackLbl = cards.filter((c) => c.model && !k.mutedCards.includes(c.id) && c.visual?.type !== "view" && !(sn.cards[c.id]?.gates.length)).map((c) => {
        const tab = activeTabOf(c, sn.cards[c.id]), cnt = k.activeCounts[c.id] ?? c.count;
        const nm = c.model!.tabs.length > 1 && tab ? tab.name : c.name;
        return cnt !== 1 ? `${cnt}× ${nm}` : nm;
      }).join("  ·  ");
      ctx.font = FONT_SMALL; ctx.fillStyle = theme.inkMuted;
      ctx.fillText(truncateToWidth(ctx, stackLbl, bw - 36), bx + 18, by + 44);
      const gateLeft = drawRightBadge(ctx, bx + bw - 148, by + 22, `${sn.passingGates}/${sn.totalGates} ${ok ? "PASS" : "FAIL"}`, ok ? theme.passBg : theme.failBg, ok ? theme.passFg : theme.failFg);
      if (bSym && totals[idx] > 0) drawRightBadge(ctx, gateLeft - 8, by + 22, `${fmtNum(totals[idx], 3)} ${bUnit}`, theme.pillBg, theme.inkSecondary, theme.divider);
      const focusRect: Rect = { x: bx + bw - 134, y: by + 9, width: 60, height: 26 }, forkRect: Rect = { x: bx + bw - 68, y: by + 9, width: 54, height: 26 };
      drawPill(ctx, focusRect.x, focusRect.y, focusRect.width, focusRect.height, 6, theme.accent);
      ctx.font = FONT_SMALL_BOLD; ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText("Focus", focusRect.x + focusRect.width / 2, focusRect.y + 13);
      drawPill(ctx, forkRect.x, forkRect.y, forkRect.width, forkRect.height, 6, theme.pillBg, theme.divider);
      ctx.fillStyle = theme.ink; ctx.fillText("Fork", forkRect.x + forkRect.width / 2, forkRect.y + 13);
      ctx.textAlign = "left";
      hitRegions.push({ kind: "artboardFocus", cardId: k.id, rect: { x: bx, y: by, width: bw, height: bh } }, { kind: "artboardFocus", cardId: k.id, rect: focusRect }, { kind: "artboardFork", cardId: k.id, rect: forkRect });
      drawDivider(ctx, bx, by + 58, bw, theme.divider);
      // Render live evaluated system inside artboard body (seamless edge-to-edge fill)
      ctx.save(); ctx.beginPath(); ctx.rect(bx + 2, by + 59, bw - 4, bh - 101); ctx.clip();
      ctx.fillStyle = theme.bg; ctx.fillRect(bx + 2, by + 59, bw - 4, bh - 101);
      ctx.translate(bx + 40 - minX, by + 72 - minY);
      renderCanvas(ctx, bw, bh, { ...state, snap: sn, baselineSnap: idx > 0 ? baseSnap : null, blinkActive: false, deltaAlpha: idx > 0 ? 0.9 : 0, conceptBoardMode: false, hideSharedRefs: true, impact: null, editingSketchCardId: null, xrayModifierGroupId: null, camera: { x: 0, y: 0, zoom: 1 }, selectedCardIds: new Set(), hoveredCardId: null, showMinimap: false, pieMenu: null, probe: null });
      ctx.restore();
      // Proportional stacked budget bar at artboard bottom
      if (bSym && totals[idx] > 0) {
        drawDivider(ctx, bx, by + bh - 42, bw, theme.divider);
        const segs = cards.map((c) => {
          if (!c.model || k.mutedCards.includes(c.id)) return null;
          const v = sn.cards[c.id]?.symbols[bSym]?.value, n = v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : 0;
          if (!Number.isFinite(n) || n <= 0 || !v || !("unit" in v) || v.unit !== bUnit) return null;
          const tab = activeTabOf(c, sn.cards[c.id]);
          return { lbl: c.model.tabs.length > 1 && tab ? tab.name : c.name, tags: c.tags, val: n };
        }).filter((x): x is { lbl: string; tags: string[]; val: number } => Boolean(x)).sort((a, b) => b.val - a.val);
        const barX = bx + 16, barY = by + bh - 31, barW = bw - 32, barH = 20;
        drawPill(ctx, barX, barY, barW, barH, 5, theme.plotBg);
        let sx = barX;
        for (const s of segs) {
          const sw = Math.max(4, (s.val / maxTot) * barW), pct = Math.round((s.val / totals[idx]) * 100);
          drawPill(ctx, sx, barY, Math.max(2, sw - 2), barH, 4, subsystemAccent(s.tags));
          const w0 = s.lbl.split(/\s+/), tag = /^\d/.test(w0[0] ?? "") && w0[1] ? `${w0[0]} ${w0[1]}` : (w0[0] ?? s.lbl);
          if (sw >= 66) { ctx.font = FONT_MONO_BOLD; ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(`${tag} ${pct}%`, sx + sw / 2, barY + 10); }
          sx += sw;
        }
        ctx.textAlign = "left";
      }
    });
    ctx.restore();
    return hitRegions;
  }
  if (state.alignGuides) {
    const lines: Array<[number, number, number, number]> = [];
    if (state.alignGuides.x !== undefined) lines.push([state.alignGuides.x, -5000, state.alignGuides.x, 5000]);
    if (state.alignGuides.y !== undefined) lines.push([-5000, state.alignGuides.y, 5000, state.alignGuides.y]);
    drawDashedGuide(ctx, "#ec4899", 1 / camera.zoom, [4 / camera.zoom, 3 / camera.zoom], lines);
  }
  if (state.grabAxis && state.grabAxis.axis !== "none") {
    const { x: ox, y: oy } = state.grabAxis.originWorld, isX = state.grabAxis.axis === "x";
    drawDashedGuide(ctx, isX ? "#ef4444" : "#22c55e", 1.2 / camera.zoom, [6 / camera.zoom, 4 / camera.zoom], [isX ? [ox - 5000, oy, ox + 5000, oy] : [ox, oy - 5000, ox, oy + 5000]]);
  }
  const collapsedParents = state.collapsedParents ?? new Set<string>(), hiddenCards = hiddenByCollapsedParent(doc, collapsedParents);
  for (const c of Object.values(doc.cards)) if ((!c.muted && snap.cards[c.id]?.status.state === "muted") || (state.hideSharedRefs && !c.model && c.visual?.type === "sketch" && !snap.cards[c.id]?.sketch)) hiddenCards.add(c.id);
  const collapsedAncestorOf = new Map<string, string>(), collapsedDescendants = new Map<string, Card[]>();
  if (collapsedParents.size > 0) {
    for (const card of Object.values(doc.cards)) {
      let pid = card.parentId, outermost: string | null = null;
      const seen = new Set<string>([card.id]);
      while (pid && !seen.has(pid)) { if (collapsedParents.has(pid)) outermost = pid; seen.add(pid); pid = doc.cards[pid]?.parentId; }
      if (outermost) { collapsedAncestorOf.set(card.id, outermost); (collapsedDescendants.get(outermost) ?? collapsedDescendants.set(outermost, []).get(outermost)!).push(card); }
    }
  }
  const staleLinkIds = new Set(snap.staleLinks.map((s) => s.linkId));
  const cardHeights = new Map<string, number>(), portAnchors = new Map<string, PortAnchors>();
  const cardAabbs: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id], chipKids = collapsedParents.has(card.id) ? collapsedDescendants.get(card.id) : undefined;
    const rollupCount = Object.keys(ce?.subtreeRollups ?? {}).length;
    const ch = chipKids?.length ? Math.max(82, 44 + Math.min(Math.max(1, rollupCount), 5) * 19 + (rollupCount > 5 ? 16 : 8)) : computeCardHeight(card, ce, state.cardPlots.has(card.id), state.visualMode, state.expandedMathCards);
    cardHeights.set(card.id, ch); portAnchors.set(card.id, computeCardPortAnchors(card, ce, state.visualMode, state.expandedMathCards));
    if (!hiddenCards.has(card.id)) cardAabbs.push({ id: card.id, x: card.bounds.x, y: card.bounds.y, w: card.bounds.width, h: ch });
  }
  const getCardHeight = (c: Card): number => cardHeights.get(c.id) ?? c.bounds.height;
  const linkEvalMap = new Map<string, LinkEval>(snap.links.map((le) => [le.linkId, le]));
  const flowMag = new Map<string, number>(), unitMaxMag = new Map<string, number>();
  for (const l of Object.values(doc.links)) {
    if (l.muted || l.kind.type !== "flow" || l.from.anchor !== "symbol") continue;
    const v = snap.cards[l.from.cardId]?.symbols[l.from.symbol]?.value;
    const mag = v?.kind === "scalar" ? Math.abs(v.value) : v?.kind === "ensemble" ? Math.abs(v.nominal) : NaN;
    const unit = v && "unit" in v ? v.unit : "";
    if (Number.isFinite(mag)) { flowMag.set(l.id, mag); unitMaxMag.set(unit, Math.max(unitMaxMag.get(unit) ?? 0, mag)); }
  }
  const upstreamSet = new Set(state.impact?.upstream ?? []), downstreamSet = new Set(state.impact?.downstream ?? []), focusId = state.impact?.focusCardId ?? null;
  const lod: 0 | 1 | 2 = camera.zoom < 0.32 ? 2 : camera.zoom < 0.56 ? 1 : 0;
  const hulls = computeSubsystemHulls(doc, snap, state.cardPlots, getCardHeight), hullByTag = new Map(hulls.map((h) => [h.tag, h]));
  const lod2Bundled = lod === 2 && hulls.length >= 2, hulledIds = new Set(lod2Bundled ? hulls.flatMap((h) => h.cardIds) : []);
  if (hulls.length >= 2) {
    const focusSub = state.hoveredSubsystemTag ?? null, connectedSubs = new Set<string>();
    if (focusSub) {
      connectedSubs.add(focusSub);
      for (const link of Object.values(doc.links)) {
        const ft = doc.cards[link.from.cardId]?.tags[0], tt = doc.cards[link.to.cardId]?.tags[0];
        if (ft === focusSub && tt) connectedSubs.add(tt); if (tt === focusSub && ft) connectedSubs.add(ft);
      }
    }
    for (const hull of hulls) {
      drawSubsystemHull(ctx, hull, doc, snap, state.cardPlots, getCardHeight, {
        theme, zoom: camera.zoom, lod, dimmed: (state.activeTag !== null && state.activeTag !== hull.tag) || (lod === 2 && focusSub !== null && !connectedSubs.has(hull.tag)),
        isSelected: hull.cardIds.length > 0 && hull.cardIds.every((id) => state.selectedCardIds.has(id)),
        isHovered: state.hoveredSubsystemTag === hull.tag, selectedCardIds: state.selectedCardIds, upstreamSet, downstreamSet,
        gateFlipRipples: state.gateFlipRipples, shadowPrices: state.shadowPrices, previewMutedCards: state.previewMutedCards, hitRegions,
      });
    }
  }
  // 1. Links
  const hoverId = !state.isDragging ? state.hoveredCardId : null, placedPills: Rect[] = [];
  const deferredPills: Array<{ px: number; py: number; pw: number; ph: number; label: string; bg: string; border: string; fg: string; alpha: number }> = [];
  const deferredSockets: Array<{ x: number; y: number; color: string; alpha: number; kind: "out" | "in" | "multi" }> = [];
  // Dedicated labeled input socket rail for live 2D Sketch cards (Blender Viewer / Blueprint node style)
  const sketchInputSlots = new Map<string, Array<{ linkId: string; label: string; y: number; color: string }>>();
  const sketchLinkEndY = new Map<string, number>();
  for (const l of Object.values(doc.links)) {
    if (l.muted || l.kind.type !== "flow") continue;
    const fId = collapsedAncestorOf.get(l.from.cardId) ?? l.from.cardId, tId = collapsedAncestorOf.get(l.to.cardId) ?? l.to.cardId;
    if (hiddenCards.has(fId) || hiddenCards.has(tId)) continue;
    const fc = doc.cards[fId], tc = doc.cards[tId];
    if (!fc || !tc || tc.model || tc.visual?.type !== "sketch") continue;
    const arr = sketchInputSlots.get(tId) ?? sketchInputSlots.set(tId, []).get(tId)!;
    const tab = activeTabOf(fc, snap.cards[fId]);
    const lbl = l.from.anchor === "symbol" ? l.from.symbol : (fc.model && fc.model.tabs.length > 1 && tab ? tab.name : fc.name);
    const sy = tc.bounds.y + 44 + arr.length * 24;
    arr.push({ linkId: l.id, label: lbl, y: sy, color: fc.tags.length ? subsystemAccent(fc.tags) : theme.accent });
    sketchLinkEndY.set(l.id, sy);
  }
  const portOrEdge = (card: Card, effId: string, ep: { cardId: string; anchor: string; symbol?: string }, side: "out" | "in", linkId?: string): Point2D =>
    (side === "in" && linkId && sketchLinkEndY.has(linkId) ? { x: card.bounds.x, y: sketchLinkEndY.get(linkId)! } : null)
    || (effId === ep.cardId && ep.anchor === "symbol" && ep.symbol && portAnchors.get(card.id)?.[side].get(ep.symbol))
    || { x: card.bounds.x + (side === "out" ? card.bounds.width : 0), y: card.bounds.y + getCardHeight(card) * 0.5 };
  // Group multi-source busOp:"sum" links (e.g. 3 mass -> m_total) into a visible Σ junction
  const sumGroups = new Map<string, { toCard: Card; toSym: string; end: Point2D; count: number; drawn: boolean }>();
  for (const l of Object.values(doc.links)) {
    if (l.muted || l.kind.type !== "flow" || l.to.anchor !== "symbol") continue;
    const fId = collapsedAncestorOf.get(l.from.cardId) ?? l.from.cardId, tId = collapsedAncestorOf.get(l.to.cardId) ?? l.to.cardId;
    if (hiddenCards.has(fId) || hiddenCards.has(tId)) continue;
    const tc = doc.cards[tId]; if (!tc?.model || tc.model.symbols[l.to.symbol]?.busOp !== "sum") continue;
    const key = `${tId}:${l.to.symbol}`;
    const cur = sumGroups.get(key) ?? { toCard: tc, toSym: l.to.symbol, end: portOrEdge(tc, tId, l.to, "in"), count: 0, drawn: false };
    cur.count++; sumGroups.set(key, cur);
  }
  // Pre-assign staggered vertical bus lanes per horizontal corridor so parallel orthogonal wires never overlap
  const corridorLinks = new Map<string, Array<{ id: string; sy: number }>>();
  for (const l of Object.values(doc.links)) {
    const fc = doc.cards[collapsedAncestorOf.get(l.from.cardId) ?? l.from.cardId], tc = doc.cards[collapsedAncestorOf.get(l.to.cardId) ?? l.to.cardId];
    if (!fc || !tc) continue;
    const s = portOrEdge(fc, fc.id, l.from, "out"), e = portOrEdge(tc, tc.id, l.to, "in", l.id);
    if (e.x - s.x >= 44) {
      const ck = `${Math.round(s.x / 80)}:${Math.round(e.x / 80)}`;
      const arr = corridorLinks.get(ck) ?? []; arr.push({ id: l.id, sy: s.y }); corridorLinks.set(ck, arr);
    }
  }
  const laneSlot = new Map<string, { idx: number; total: number }>();
  for (const arr of corridorLinks.values()) {
    arr.sort((a, b) => a.sy - b.sy);
    arr.forEach((item, idx) => laneSlot.set(item.id, { idx, total: arr.length }));
  }
  let laneCounter = 0;
  for (const link of Object.values(doc.links)) {
    const effFromId = collapsedAncestorOf.get(link.from.cardId) ?? link.from.cardId, effToId = collapsedAncestorOf.get(link.to.cardId) ?? link.to.cardId;
    if (lod2Bundled && hulledIds.has(effFromId) && hulledIds.has(effToId)) continue;
    if (effFromId === effToId && (hiddenCards.has(link.from.cardId) || hiddenCards.has(link.to.cardId))) continue;
    if (hiddenCards.has(effFromId) || hiddenCards.has(effToId)) continue;
    const fromCard = doc.cards[effFromId], toCard = doc.cards[effToId];
    if (!fromCard || !toCard) continue;
    const fromTag = fromCard.tags[0] ?? null, toTag = toCard.tags[0] ?? null;
    const isCrossSubsystem = Boolean(hulls.length >= 2 && fromTag && toTag && fromTag !== toTag);
    const start = portOrEdge(fromCard, effFromId, link.from, "out"), rawEnd = portOrEdge(toCard, effToId, link.to, "in", link.id);
    const sumKey = link.kind.type === "flow" && link.to.anchor === "symbol" ? `${effToId}:${link.to.symbol}` : "";
    const sumGrp = sumKey ? sumGroups.get(sumKey) : undefined;
    const useSumHub = Boolean(sumGrp && sumGrp.count >= 2 && rawEnd.x - start.x > 72);
    const end = useSumHub ? { x: rawEnd.x - 32, y: rawEnd.y } : rawEnd;
    const le = linkEvalMap.get(link.id), isLinkSelected = state.selectedLinkId === link.id;
    const editSk = state.editingSketchCardId ?? null;
    const isDirectEditLink = Boolean(editSk && toCard.id === editSk);
    const inFocus = (id: string) => id === focusId || upstreamSet.has(id) || downstreamSet.has(id);
    const isUpLink = !editSk && focusId !== null && (toCard.id === focusId || upstreamSet.has(toCard.id)) && upstreamSet.has(fromCard.id);
    const isDownLink = !editSk && focusId !== null && (fromCard.id === focusId || downstreamSet.has(fromCard.id)) && downstreamSet.has(toCard.id);
    const isHighlighted = isLinkSelected || isDirectEditLink || (!editSk && focusId !== null && inFocus(fromCard.id) && inFocus(toCard.id));
    const isHover1Hop = hoverId !== null && (fromCard.id === hoverId || toCard.id === hoverId);
    const dimByFocus = !editSk && focusId !== null && !isHighlighted;
    const dimByTag = state.activeTag !== null && !fromCard.tags.includes(state.activeTag) && !toCard.tags.includes(state.activeTag);
    const blockers = cardAabbs.filter((b) => b.id !== fromCard.id && b.id !== toCard.id && segmentIntersectsRect(start.x, start.y, end.x, end.y, b.x - 10, b.y - 10, b.w + 20, b.h + 20));
    ctx.save();
    const isProvenance = link.kind.type === "provenance", isStale = isProvenance && staleLinkIds.has(link.id);
    const isErr = Boolean(le && ERR_LINK_STATUS.has(le.status));
    const isActiveWire = isLinkSelected || isHover1Hop || isHighlighted || isDirectEditLink || isErr || isStale;
    const baseAlpha = lod === 1 && !isHighlighted ? (isCrossSubsystem ? 0.28 : 0.16) : isStale || isErr ? 0.94 : isProvenance ? 0.36 : 0.34;
    ctx.globalAlpha = editSk ? (isDirectEditLink ? 0.95 : 0.1) : dimByFocus || dimByTag ? 0.08 : link.muted ? 0.16 : isHover1Hop || isLinkSelected ? 0.96 : isHighlighted ? 0.88 : hoverId !== null ? 0.16 : baseAlpha;
    const subCol = !isProvenance && fromCard.tags.length ? subsystemAccent(fromCard.tags) : theme.linkDefault;
    const stroke = isLinkSelected ? theme.ink : isDirectEditLink ? theme.accent : isErr ? theme.failFg : isStale ? theme.amberFg : isProvenance ? theme.inkSubtle : isActiveWire ? subCol : theme.linkDefault;
    ctx.strokeStyle = stroke;
    const fm = flowMag.get(link.id), fUnit = link.from.anchor === "symbol" ? ((snap.cards[link.from.cardId]?.symbols[link.from.symbol]?.value as { unit?: string } | undefined)?.unit ?? "") : "";
    const fMax = unitMaxMag.get(fUnit) ?? 0;
    const flowW = !isProvenance && fm !== undefined && fMax > 0 ? 1.1 + 1.0 * Math.sqrt(Math.min(1, fm / fMax)) : 1.25;
    const screenW = isLinkSelected ? Math.max(2.4, flowW + 0.6) : isHover1Hop ? Math.max(2.0, flowW + 0.45) : isHighlighted ? Math.max(1.75, flowW + 0.25) : isProvenance ? 1.1 : Math.min(1.45, flowW);
    ctx.lineWidth = lod === 0 ? screenW : screenW / camera.zoom;
    if (link.muted) ctx.setLineDash([5, 4]); else if (isProvenance) ctx.setLineDash([4, 4]);
    let midpoint: Point2D;
    if (blockers.length > 0 || end.x - start.x < 44) {
      const topY = (blockers.length ? Math.min(...blockers.map((b) => b.y)) : Math.min(fromCard.bounds.y, toCard.bounds.y)) - 22;
      const botY = (blockers.length ? Math.max(...blockers.map((b) => b.y + b.h)) : Math.max(fromCard.bounds.y + getCardHeight(fromCard), toCard.bounds.y + getCardHeight(toCard))) + 22;
      const avgY = (start.y + end.y) * 0.5, channelY = (Math.abs(avgY - topY) <= Math.abs(botY - avgY) ? topY : botY) + ((laneCounter++ % 5) - 2) * 10;
      const stubOut = start.x + 22, stubIn = end.x - 22;
      drawRoundedPolyline(ctx, [start, { x: stubOut, y: start.y }, { x: stubOut, y: channelY }, { x: stubIn, y: channelY }, { x: stubIn, y: end.y }, end], 10);
      ctx.stroke(); midpoint = { x: (stubOut + stubIn) * 0.5, y: channelY };
    } else if (Math.abs(end.y - start.y) < 3) {
      ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      midpoint = { x: (start.x + end.x) * 0.5, y: start.y };
    } else {
      const slot = laneSlot.get(link.id), nLanes = slot?.total ?? 1, iLane = slot?.idx ?? 0;
      const span = end.x - start.x, step = Math.min(14, Math.max(8, (span - 48) / Math.max(1, nLanes + 1)));
      const laneOffset = (iLane - (nLanes - 1) * 0.5) * step;
      const midX = Math.max(start.x + 20, Math.min(end.x - 20, (start.x + end.x) * 0.5 + laneOffset));
      drawRoundedPolyline(ctx, [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end], 10);
      ctx.stroke();
      midpoint = { x: midX, y: (start.y + end.y) * 0.5 };
    }
    const shouldPulse = isActiveWire && !isProvenance && !link.muted && !dimByFocus && !dimByTag && (!editSk || isDirectEditLink) && (fm === undefined || fm > 1e-9);
    if (shouldPulse) drawSignalPulse(ctx, isErr ? theme.failFg : stroke, theme.ink, lod, camera.zoom, state.nowMs ?? 0);
    ctx.setLineDash([]);
    if (lod === 0 || isHighlighted || (lod === 1 && isCrossSubsystem)) {
      deferredSockets.push({ x: start.x, y: start.y, color: isActiveWire ? stroke : theme.inkSubtle, alpha: isActiveWire ? ctx.globalAlpha : 0.45, kind: "out" });
      if (!useSumHub) deferredSockets.push({ x: end.x, y: end.y, color: isActiveWire ? stroke : theme.inkSubtle, alpha: isActiveWire ? ctx.globalAlpha : 0.45, kind: "in" });
    }
    if (useSumHub && sumGrp && !sumGrp.drawn) {
      sumGrp.drawn = true;
      const hubActive = isActiveWire || hoverId === sumGrp.toCard.id || focusId === sumGrp.toCard.id;
      ctx.save(); ctx.globalAlpha = editSk ? 0.14 : hubActive ? 0.94 : 0.45; ctx.strokeStyle = hubActive ? theme.accent : theme.linkDefault; ctx.lineWidth = hubActive ? 1.9 : 1.35;
      ctx.beginPath(); ctx.moveTo(end.x, end.y); ctx.lineTo(rawEnd.x, rawEnd.y); ctx.stroke();
      deferredSockets.push({ x: rawEnd.x, y: rawEnd.y, color: hubActive ? theme.accent : theme.inkSubtle, alpha: editSk ? 0.2 : hubActive ? 1 : 0.55, kind: "multi" });
      // Compact Σ junction ring
      ctx.fillStyle = theme.cardBg; ctx.strokeStyle = hubActive ? theme.accent : theme.linkDefault; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(end.x, end.y, 7.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.font = FONT_MONO_BOLD; ctx.fillStyle = hubActive ? theme.accent : theme.inkMuted; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("Σ", end.x, end.y + 0.5); ctx.textAlign = "left";
      if (hubActive) {
        const sumFmt = snap.cards[sumGrp.toCard.id]?.symbols[sumGrp.toSym]?.formatted;
        const sumLbl = sumFmt ? `Σ ${sumGrp.toSym} ${compactValueText(sumFmt).split("±")[0].trim()}` : `Σ ${sumGrp.toSym}`;
        ctx.font = FONT_LINK_PILL; const sw = ctx.measureText(sumLbl).width + 10, sh = 15, sx = end.x - sw - 10, sy = end.y - sh / 2;
        placedPills.push({ x: sx, y: sy, width: sw, height: sh });
        deferredPills.push({ px: sx, py: sy, pw: sw, ph: sh, label: sumLbl, alpha: 0.96, bg: theme.linkPillBg, border: theme.accent, fg: theme.ink });
      }
      ctx.restore();
    }
    const symName = link.from.anchor === "symbol" ? link.from.symbol : "";
    const valShort = le?.formatted && le.formatted !== "—" && le.formatted !== "live" ? compactValueText(le.formatted).split("±")[0].trim() : "";
    const hasMeaningfulLabel = isErr || isStale || Boolean(symName || valShort);
    const showFocusedPill = hasMeaningfulLabel && !useSumHub && (isLinkSelected || isHover1Hop || isErr || isStale || (!editSk && isHighlighted));
    if (showFocusedPill || (useSumHub && (isLinkSelected || isHover1Hop))) {
      const errLbl = le?.status === "cycle" ? "! CYCLE" : le?.status === "unit-mismatch" ? "! UNIT" : le?.status === "missing-source" ? "! MISSING"
        : le?.message ? `! ${le.message.slice(0, 18)}${le.message.length > 18 ? "…" : ""}` : "! ERR";
      const label = isStale ? "! STALE" : isErr ? errLbl : symName && valShort ? `${symName} ${valShort}` : valShort || symName || "·";
      ctx.font = FONT_LINK_PILL;
      const pw = Math.max(22, ctx.measureText(label).width + 10), ph = 15;
      const px = midpoint.x - pw / 2;
      let py = midpoint.y - ph / 2;
      const overlaps = (rx: number, ry: number) => placedPills.some((p) => rx < p.x + p.width + 4 && rx + pw + 4 > p.x && ry < p.y + p.height + 5 && ry + ph + 5 > p.y);
      for (let step = 1; step <= 6 && overlaps(px, py); step++) {
        const up = py - step * (ph + 6), dn = py + step * (ph + 6);
        if (!overlaps(px, up)) { py = up; break; } if (!overlaps(px, dn)) { py = dn; break; }
      }
      placedPills.push({ x: px, y: py, width: pw, height: ph });
      deferredPills.push({
        px, py, pw, ph, label, alpha: ctx.globalAlpha,
        bg: isLinkSelected ? theme.ink : isErr ? theme.failBg : isStale ? theme.amberBg : theme.linkPillBg,
        border: isLinkSelected ? theme.ink : isStale ? theme.amberFg : stroke,
        fg: isLinkSelected ? theme.cardBg : isErr ? theme.failFg : isStale ? theme.amberFg : theme.ink,
      });
      hitRegions.push({ kind: "link", cardId: fromCard.id, linkId: link.id, rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 } });
    } else if (lod === 0) hitRegions.push({ kind: "link", cardId: fromCard.id, linkId: link.id, rect: { x: midpoint.x - 16, y: midpoint.y - 10, width: 32, height: 20 } });
    ctx.restore();
  }
  for (const p of deferredPills) {
    ctx.save(); ctx.globalAlpha = p.alpha; ctx.font = FONT_LINK_PILL;
    drawTextPill(ctx, p.px, p.py, p.pw, p.ph, 4, p.bg, p.fg, p.label, p.px + 5, p.py + p.ph / 2, p.border); ctx.restore();
  }
  for (const g of state.dragGhosts ?? []) drawConstructionGhost(ctx, g);
  for (const g of state.proposalGhostRects ?? []) drawConstructionGhost(ctx, g, "+ NEW");
  if (state.proposalGhostLinks?.length) {
    ctx.save(); ctx.globalAlpha = 0.55; ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    for (const l of state.proposalGhostLinks) {
      const mx = (l.from.x + l.to.x) * 0.5;
      drawRoundedPolyline(ctx, [l.from, { x: mx, y: l.from.y }, { x: mx, y: l.to.y }, l.to], 10);
      ctx.stroke();
    }
    ctx.restore();
  }
  // 2. Unified 3-Plane Cards (frustum-culled with 80px margin; at LOD 2, still render un-hulled cards)
  const activeIds = state.activeSeqStepCaseId ? [...snap.activeCases, state.activeSeqStepCaseId] : snap.activeCases;
  const focusIsView = focusId !== null && doc.cards[focusId]?.visual?.type === "view";
  const cullPad = 80;
  const worldMinX = -camera.x / camera.zoom - cullPad, worldMaxX = (width - camera.x) / camera.zoom + cullPad;
  const worldMinY = -camera.y / camera.zoom - cullPad, worldMaxY = (height - camera.y) / camera.zoom + cullPad;
  const editSkId = state.editingSketchCardId ?? null;
  const editDrivers = new Set<string>();
  const hoverDrivers = new Set<string>();
  if (editSkId) for (const l of Object.values(doc.links)) if (!l.muted && l.kind.type === "flow" && l.to.cardId === editSkId) editDrivers.add(l.from.cardId);
  if (hoverId && doc.cards[hoverId]?.visual?.type === "sketch") for (const l of Object.values(doc.links)) if (!l.muted && l.kind.type === "flow" && l.to.cardId === hoverId) hoverDrivers.add(l.from.cardId);
  for (const card of Object.values(doc.cards)) {
    if (hiddenCards.has(card.id) || (lod2Bundled && hulledIds.has(card.id))) continue;
    const ch = getCardHeight(card);
    if (card.bounds.x + card.bounds.width < worldMinX || card.bounds.x > worldMaxX || card.bounds.y + ch < worldMinY || card.bounds.y > worldMaxY) continue;
    const ce = snap.cards[card.id], baseCe = state.baselineSnap?.cards[card.id];
    const isSelected = state.selectedCardIds.has(card.id), isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
    const isUpstream = editSkId ? editDrivers.has(card.id) : (upstreamSet.has(card.id) || hoverDrivers.has(card.id)), isDownstream = editSkId ? false : downstreamSet.has(card.id);
    const dimByFocus = focusId !== null && !focusIsView && card.visual?.type !== "view" && card.id !== focusId && !isUpstream && !isDownstream;
    const dimByTag = state.activeTag !== null && !card.tags.includes(state.activeTag);
    const dimByEdit = editSkId !== null && card.id !== editSkId && !editDrivers.has(card.id);
    const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);
    const chipKids = collapsedParents.has(card.id) ? collapsedDescendants.get(card.id) : undefined;
    ctx.save();
    ctx.globalAlpha = dimByTag ? 0.14 : dimByFocus ? 0.24 : state.blinkActive && !blinkChanged ? 0.5
      : card.muted || ce?.status.state === "muted" ? 0.42
      : state.lens === "margin" && (!ce || ce.gates.length === 0) && !isSelected && !isHovered ? 0.46 : 1.0;
    if (dimByEdit) ctx.globalAlpha *= 0.26;
    else if (editSkId !== null && editDrivers.has(card.id)) ctx.globalAlpha *= 0.88;
    const effCount = effectiveActiveCount(doc, card, activeIds, state.activeSeqStepIndex);
    const isPureSketch = card.visual?.type === "sketch" && !card.model;
    const isRichVisual = isPureSketch || card.visual?.type === "view" || card.visual?.type === "media" || card.visual?.type === "crop";
    if (isPureSketch) drawSketchCard(ctx, state, theme, card, ch, isSelected, isHovered, hitRegions, sketchInputSlots.get(card.id));
    else if (chipKids?.length && lod === 0) drawSubsystemChip(ctx, card, ce, chipKids, snap, ch, theme, isSelected, isUpstream, isDownstream, hitRegions);
    else if (lod === 0 || isRichVisual) drawCard(ctx, state, theme, card, ce, baseCe, { height: ch, isSelected, isHovered, isUpstream, isDownstream, effectiveActiveCount: effCount, blinkChanged, hitRegions });
    else drawCardSemanticPlate(ctx, card, ce, ch, { theme, zoom: camera.zoom, isSelected, isUpstream, isDownstream, hitRegions });
    ctx.restore();
  }
  // 3. Blender-style border-straddling sockets drawn cleanly on top of card frames
  if (deferredSockets.length && lod < 2) {
    const s = lod === 0 ? 1 : 1 / camera.zoom;
    for (const sk of deferredSockets) {
      ctx.save(); ctx.globalAlpha = Math.max(0.22, sk.alpha);
      if (sk.kind === "multi") {
        // Vertical capsule multi-input socket (Blender Geometry Nodes style)
        drawPill(ctx, sk.x - 4.5 * s, sk.y - 8 * s, 9 * s, 16 * s, 4.5 * s, theme.bg);
        drawPill(ctx, sk.x - 3.2 * s, sk.y - 6.5 * s, 6.4 * s, 13 * s, 3.2 * s, sk.color);
        ctx.fillStyle = theme.cardBg; ctx.beginPath(); ctx.arc(sk.x, sk.y, 1.5 * s, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = theme.bg; ctx.beginPath(); ctx.arc(sk.x, sk.y, 5.8 * s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = sk.color; ctx.beginPath(); ctx.arc(sk.x, sk.y, 4.1 * s, 0, Math.PI * 2); ctx.fill();
        if (sk.kind === "in") { ctx.fillStyle = theme.cardBg; ctx.beginPath(); ctx.arc(sk.x, sk.y, 1.7 * s, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.restore();
    }
  }
  if (lod2Bundled) {
    drawSubsystemFlowBundles(ctx, doc, hulls, hullByTag, linkEvalMap, theme, camera.zoom, {
      hoveredSubsystemTag: state.hoveredSubsystemTag ?? null, hoveredBundleKey: state.hoveredBundleKey ?? null,
      selectedBundleLinkIds: state.selectedBundleLinkIds ?? null, previewMutedCards: state.previewMutedCards ?? null, hitRegions,
    });
  }
  if (state.draftLink) {
    const dl = state.draftLink, targetPt = dl.snappedTarget?.point ?? dl.mismatchTarget?.point ?? dl.cursorWorld;
    const midX = (dl.startWorld.x + targetPt.x) * 0.5;
    ctx.save();
    drawRoundedPolyline(ctx, [dl.startWorld, { x: midX, y: dl.startWorld.y }, { x: midX, y: targetPt.y }, targetPt], 10);
    ctx.strokeStyle = dl.snappedTarget ? theme.passFg : dl.mismatchTarget ? theme.failFg : theme.accent;
    ctx.lineWidth = 2.2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    if (dl.snappedTarget) {
      drawPortSocket(ctx, targetPt.x, targetPt.y, 7, "transparent", theme.passFg, 2);
      drawPortSocket(ctx, targetPt.x, targetPt.y, 3.2, theme.passFg, theme.passFg, 1);
      const pill = `${dl.fromSymbol} → ${dl.snappedTarget.symbol}`; ctx.font = FONT_MONO_BOLD;
      drawTextPill(ctx, targetPt.x + 12, targetPt.y - 20, ctx.measureText(pill).width + 12, 18, 5, theme.passBg, theme.passFg, pill, targetPt.x + 18, targetPt.y - 11, theme.passFg, 1.2);
    } else if (dl.mismatchTarget) {
      drawPortSocket(ctx, targetPt.x, targetPt.y, 7, "transparent", theme.failFg, 2);
      const pill = `${dl.sourceUnit || "?"} ✕ ${dl.mismatchTarget.unit}`; ctx.font = FONT_MONO_BOLD;
      drawTextPill(ctx, targetPt.x + 12, targetPt.y - 20, ctx.measureText(pill).width + 12, 18, 5, theme.failBg, theme.failFg, pill, targetPt.x + 18, targetPt.y - 11, theme.failFg, 1.2);
    }
    ctx.restore();
  }
  if (state.cropCardId && state.cropDragRect) {
    const r = state.cropDragRect; ctx.save();
    drawBoxOverlay(ctx, r, "rgba(245, 158, 11, 0.14)", "#f59e0b", 1.8 / camera.zoom, [5 / camera.zoom, 4 / camera.zoom]);
    ctx.font = FONT_MONO_BOLD; drawTextPill(ctx, r.x, r.y - 18, 42, 16, 4, "#f59e0b", "#111214", "CROP", r.x + 6, r.y - 10); ctx.restore();
  }
  if (state.activeBlueprint && state.blueprintCursor) {
    const gx = Math.round(state.blueprintCursor.x / 20) * 20, gy = Math.round(state.blueprintCursor.y / 20) * 20, byAlias = new Map<string, Rect>();
    for (const c of state.activeBlueprint.cards) { const r: Rect = { x: gx + c.dx, y: gy + c.dy, width: c.width, height: c.height }; byAlias.set(c.alias, r); drawConstructionGhost(ctx, r, c.name); }
    ctx.save(); ctx.globalAlpha = 0.42; ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    for (const l of state.activeBlueprint.links) { const f = byAlias.get(l.fromAlias), to = byAlias.get(l.toAlias); if (f && to) { ctx.beginPath(); ctx.moveTo(f.x + f.width, f.y + f.height * 0.5); ctx.lineTo(to.x, to.y + to.height * 0.5); ctx.stroke(); } }
    ctx.restore();
  }
  if (state.draftInk && state.draftInk.points.length >= 2) {
    const di = state.draftInk, pts = di.points, p0 = pts[0], p1 = pts[pts.length - 1];
    ctx.save(); ctx.strokeStyle = di.color; ctx.lineWidth = di.width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (di.tool === "pen") {
      ctx.beginPath(); pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y))); ctx.stroke();
    } else if (di.tool === "line") {
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    } else if (di.tool === "rect") {
      ctx.strokeRect(Math.min(p0.x, p1.x), Math.min(p0.y, p1.y), Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y));
    } else if (di.tool === "circle") {
      ctx.beginPath(); ctx.arc((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, Math.hypot(p1.x - p0.x, p1.y - p0.y) / 2, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
  if (state.marquee) { ctx.save(); drawBoxOverlay(ctx, state.marquee, "rgba(56, 189, 248, 0.1)", theme.accent, 1 / camera.zoom); ctx.restore(); }
  ctx.restore();
  // Screen-space overlays
  if (state.probe) drawProbeHud(ctx, state.probe, state.probe.worldX * camera.zoom + camera.x, state.probe.worldY * camera.zoom + camera.y, width, height, theme);
  if (state.xrayTarget) drawXrayPopover(ctx, state.xrayTarget, doc, snap, width, height, theme, camera);
  if (state.hoveredError) drawErrorTooltip(ctx, state.hoveredError, width, height, theme);
  if (state.showMinimap && Object.keys(doc.cards).length >= 2) drawMinimap(ctx, doc, snap, state.selectedCardIds, camera, width, height, theme);
  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu, theme);
  if (state.editingSketchCardId && doc.cards[state.editingSketchCardId]) {
    const skCard = doc.cards[state.editingSketchCardId], lbl = state.xrayModifierGroupId ? `X-Ray Modifier: ${state.xrayModifierGroupId} · Tab to exit` : `Edit Sketch: ${skCard.name} · Tab / Esc to exit`;
    ctx.save(); ctx.font = FONT_MONO_BOLD; const tw = ctx.measureText(lbl).width + 24;
    drawTextPill(ctx, width / 2 - tw / 2, 54, tw, 24, 12, theme.cardBg, theme.accent, lbl, width / 2 - tw / 2 + 12, 66, theme.accent, 1.3);
    ctx.restore();
  }
  if (state.scrubLabel) {
    ctx.save(); ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 22;
    ctx.shadowColor = theme.cardShadow; ctx.shadowBlur = 12;
    drawTextPill(ctx, width / 2 - tw / 2, 54, tw, 24, 12, theme.cardBg, theme.ink, state.scrubLabel, width / 2 - tw / 2 + 11, 66, theme.accent, 1.2);
    ctx.restore();
  }
  return hitRegions;
}

function computeCardPortAnchors(card: Card, ce: CardEval | undefined, visualMode?: boolean, expanded?: Set<string>): PortAnchors {
  const out = new Map<string, Point2D>(), inn = new Map<string, Point2D>(), tab = activeTabOf(card, ce);
  if (!card.model || !tab || card.visual?.type === "view") return { out, in: inn };
  const inst = isInstrumentCard(card, ce, visualMode, expanded);
  let curY = card.bounds.y + 40 + (card.model.tabs.length > 1 ? 24 : 0) + (ce?.status.state === "error" ? 22 : 0) + (inst ? 52 : (tab.fidelity.kind === "linked" && tab.lines.length === 0 ? 18 : 0));
  const definedSyms = new Set(tab.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)));
  const freeRhs = extractFreeRhsVars(tab.lines, definedSyms), gateLines = new Set(ce?.gates.map((g) => g.lineIndex) ?? []);
  const midY = card.bounds.y + 40 + (card.model.tabs.length > 1 ? 24 : 0) + 24;
  // Pass 1: record visible row Ys and symbol->consumer-line graph so hidden Visual-mode inputs route to their target gate/row
  const visYOfLine = new Map<number, number>(), symToLines = new Map<string, number[]>();
  const lineSyms = tab.lines.map((l) => l.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
  let scanY = curY;
  for (let i = 0; i < tab.lines.length; i++) {
    const line = tab.lines[i], sym = parseAssignSym(line);
    const isVis = !inst || gateLines.has(i) || (Boolean(parseScrubLiteral(line)) && !(sym && card.model.symbols[sym]?.lock === "sacred"));
    if (isVis) { visYOfLine.set(i, scanY + 9); scanY += 25 + (gateLines.has(i) ? 10 : 0) + (lineErrorOf(ce, line, i) ? 18 : 0); }
    for (const id of lineSyms[i]) if (id !== sym) (symToLines.get(id) ?? symToLines.set(id, []).get(id)!).push(i);
  }
  const targetVisY = (startSym: string): number => {
    const q = [startSym], seen = new Set<string>([startSym]);
    while (q.length) {
      const s = q.shift()!;
      for (const li of symToLines.get(s) ?? []) {
        const vy = visYOfLine.get(li); if (vy !== undefined) return vy;
        const lhs = parseAssignSym(tab.lines[li]); if (lhs && !seen.has(lhs)) { seen.add(lhs); q.push(lhs); }
      }
    }
    return midY;
  };
  const hiddenByY = new Map<number, string[]>();
  for (let i = 0; i < tab.lines.length; i++) {
    const line = tab.lines[i], sym = parseAssignSym(line), frees = freeRhs.get(i) ?? [];
    const vy = visYOfLine.get(i);
    if (sym) out.set(sym, { x: card.bounds.x + card.bounds.width, y: vy ?? midY });
    for (const fs of frees) if (!inn.has(fs)) {
      if (vy !== undefined) inn.set(fs, { x: card.bounds.x, y: vy });
      else { const ty = targetVisY(fs); (hiddenByY.get(ty) ?? hiddenByY.set(ty, []).get(ty)!).push(fs); }
    }
    if (sym && !inn.has(sym)) inn.set(sym, { x: card.bounds.x, y: vy ?? midY });
  }
  for (const [ty, syms] of hiddenByY) syms.forEach((fs, k) => inn.set(fs, { x: card.bounds.x, y: syms.length === 1 ? ty : ty + (k - (syms.length - 1) / 2) * 10 }));
  if (!inst) for (const [sym] of extraCardSymbolRows(tab, ce, definedSyms)) { if (!out.has(sym)) out.set(sym, { x: card.bounds.x + card.bounds.width, y: scanY + 9 }); scanY += 25; }
  return { out, in: inn };
}

function drawConstructionGhost(ctx: CanvasRenderingContext2D, r: Rect, label?: string): void {
  ctx.save(); ctx.globalAlpha = 0.42; ctx.setLineDash([6, 4]);
  drawPill(ctx, r.x, r.y, r.width, r.height, 9, "rgba(56, 189, 248, 0.14)", "#38bdf8", 1.6);
  if (label) { ctx.setLineDash([]); ctx.font = FONT_MONO_BOLD; ctx.fillStyle = "#38bdf8"; ctx.textBaseline = "top"; ctx.fillText(label, r.x + 10, r.y + 8); }
  ctx.restore();
}

function formatNumericDelta(cur: SymbolEval, base: SymbolEval): string | null {
  const cv = cur.value.kind === "scalar" ? cur.value.value : cur.value.kind === "ensemble" ? cur.value.nominal : NaN;
  const bv = base.value.kind === "scalar" ? base.value.value : base.value.kind === "ensemble" ? base.value.nominal : NaN;
  const cu = "unit" in cur.value ? cur.value.unit : "", bu = "unit" in base.value ? base.value.unit : "";
  if (!Number.isFinite(cv) || !Number.isFinite(bv) || cu !== bu) return null;
  const d = cv - bv;
  if (Math.abs(d) <= (Math.abs(bv) > 1e-30 ? Math.abs(bv) * 0.002 : 1e-15)) return null;
  const abs = Math.abs(d), p = cu && cu !== "1" ? parseAnyQuantity(`${abs} ${cu}`) : null;
  return `${d > 0 ? "+" : "−"}${p ? formatScaledUnit(p.value, p.baseUnit) : cu && cu !== "1" ? `${fmtNum(abs, 2)} ${cu}` : fmtNum(abs, 2)}`;
}

function cardChangedFromBaseline(ce: CardEval | undefined, baseCe: CardEval | undefined): boolean {
  if (!ce || !baseCe) return ce !== baseCe;
  if (ce.gates.length !== baseCe.gates.length) return true;
  for (let i = 0; i < ce.gates.length; i++) if (ce.gates[i].pass !== baseCe.gates[i].pass) return true;
  for (const [k, v] of Object.entries(ce.symbols)) if (baseCe.symbols[k]?.formatted !== v.formatted) return true;
  return false;
}

function drawSubsystemChip(
  ctx: CanvasRenderingContext2D, card: Card, ce: CardEval | undefined, children: Card[], snap: EvaluatedSnapshot,
  h: number, t: ThemePalette, isSelected: boolean, isUpstream: boolean, isDownstream: boolean, hitRegions: HitRegion[],
): void {
  const { x, y, width: w } = card.bounds, R = 9;
  let totalGates = 0, failGates = 0;
  for (const child of children) { const cce = snap.cards[child.id]; if (cce) { totalGates += cce.gates.length; failGates += cce.gates.filter((g) => !g.pass).length; } }
  const hasFail = failGates > 0, hasPass = totalGates > 0 && !hasFail;
  ctx.save(); ctx.strokeStyle = isSelected ? t.cardSelectedBorder : t.cardBorder; ctx.lineWidth = 2;
  for (const frac of [0.3, 0.5, 0.7]) { const py = y + h * frac; ctx.beginPath(); ctx.moveTo(x - 5, py); ctx.lineTo(x, py); ctx.moveTo(x + w, py); ctx.lineTo(x + w + 5, py); ctx.stroke(); }
  ctx.restore();
  drawCardShell(ctx, x, y, w, h, R, t.cardHeaderBg, isSelected, t);
  roundRect(ctx, x, y, w, h, R);
  ctx.strokeStyle = isSelected ? t.cardSelectedBorder : hasFail ? t.failFg : isUpstream || isDownstream ? t.accent : t.cardBorder;
  ctx.lineWidth = isSelected ? 1.6 : 1.25; ctx.stroke();
  if (isSelected) drawCornerReticle(ctx, x, y, w, h, R, t.cardSelectedBorder);
  let rightCursor = x + w - 10;
  if (hasFail) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg) - 5;
  else if (hasPass) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg) - 5;
  rightCursor = drawRightBadge(ctx, rightCursor, y + 17, `${children.length} cards`, t.pillBg, t.inkMuted, t.divider);
  ctx.font = FONT_SANS; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText("▸", x + 10, y + 17);
  ctx.fillStyle = t.ink; ctx.fillText(truncateToWidth(ctx, card.name, Math.max(40, rightCursor - x - 30)), x + 23, y + 17);
  hitRegions.push({ kind: "title", cardId: card.id, rect: { x, y, width: w, height: h } });
  drawDivider(ctx, x, y + 34, w, t.divider);
  const rollups = Object.entries(ce?.subtreeRollups ?? {});
  let curY = y + 46;
  if (!rollups.length) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("Double-click or Tab to expand", x + 12, curY + 4); return; }
  for (const [sym, se] of rollups.slice(0, 5)) {
    const valLeft = drawTelemetryValue(ctx, compactValueText(se.formatted), x + w - 12, curY, t);
    ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted; ctx.fillText(truncateToWidth(ctx, sym, Math.max(40, valLeft - x - 18)), x + 12, curY); curY += 19;
  }
  if (rollups.length > 5) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText(`+${rollups.length - 5} more`, x + 12, curY); }
}

function drawCard(
  ctx: CanvasRenderingContext2D, state: RenderState, t: ThemePalette,
  card: Card, ce: CardEval | undefined, baseCe: CardEval | undefined,
  c: { height: number; isSelected: boolean; isHovered: boolean; isUpstream: boolean; isDownstream: boolean; effectiveActiveCount: number; blinkChanged: boolean; hitRegions: HitRegion[] },
): void {
  const { x, y, width: w } = card.bounds, h = c.height, R = 9;
  const hasFail = ce ? ce.gates.some((g) => !g.muted && !g.pass) : false, hasPass = ce ? ce.gates.some((g) => !g.muted) && !hasFail : false;
  const hasErr = Boolean(ce?.status.state === "error" || (ce && (Object.keys(ce.errors).length > 0 || Object.values(ce.symbols).some((s) => Boolean(s.error)))));
  const domainCode = subsystemCode(card.tags), deltaAlpha = state.deltaAlpha ?? 0, dark = getTheme(state.theme).polarity === "dark";
  const amberChipBg = dark ? t.amberBg : "rgba(217, 119, 6, 0.14)", amberChipFg = dark ? t.amberFg : "#92400e", amberChipBorder = dark ? "rgba(252, 211, 77, 0.28)" : "rgba(180, 83, 9, 0.35)";
  drawCardShell(ctx, x, y, w, h, R, c.blinkChanged ? t.cardBgBlink : t.cardBg, c.isSelected || c.isHovered, t);
  const worstMargin = ce && ce.gates.length > 0 ? Math.min(...ce.gates.map((g) => g.marginPct ?? (g.pass ? 25 : -25))) : null;
  ctx.save(); roundRect(ctx, x, y, w, h, R); ctx.clip();
  if (state.lens === "margin" && worstMargin !== null) {
    ctx.fillStyle = hasFail || worstMargin < 0 ? t.failRowWash : worstMargin < 15 ? t.amberBg : t.passRowWash;
    ctx.globalAlpha *= worstMargin >= 0 && worstMargin < 15 ? 0.22 : 0.85; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.055)"; ctx.fillRect(x, y, w, 1); ctx.restore();
  if (state.proposalCardIds.has(card.id)) {
    const prev = Boolean(state.proposalPreviewActive);
    ctx.save(); ctx.globalAlpha *= prev ? 0.42 : 0.85; ctx.setLineDash([6, 4]);
    drawPill(ctx, x - 4, y - 4, w + 8, h + 8, R + 3, prev ? "rgba(56, 189, 248, 0.14)" : "transparent", prev ? "#38bdf8" : t.accent, prev ? 1.8 : 1.6); ctx.restore();
  }
  const frame = cardFrameStyle(t, { isSelected: c.isSelected, lens: state.lens, blinkChanged: c.blinkChanged, isUpstream: c.isUpstream, isDownstream: c.isDownstream }, hasFail || hasErr, worstMargin);
  ctx.save(); ctx.globalAlpha *= frame.alpha; roundRect(ctx, x, y, w, h, R); ctx.strokeStyle = frame.border; ctx.lineWidth = frame.lineWidth; ctx.stroke(); ctx.restore();
  const ripple = state.gateFlipRipples?.get(card.id);
  if (ripple && state.nowMs !== undefined) {
    const age = (state.nowMs - ripple.startMs) / 900;
    if (age >= 0 && age < 1) {
      const col = ripple.pass ? t.passFg : t.failFg, exp = age * 26, alpha = (1 - age) * 0.85;
      ctx.save(); ctx.globalAlpha = alpha; roundRect(ctx, x - exp, y - exp, w + exp * 2, h + exp * 2, R + exp * 0.5);
      ctx.strokeStyle = col; ctx.lineWidth = 2.2 * (1 - age * 0.6); ctx.stroke();
      const tag = ripple.pass ? "✓ CLEARED" : "✕ BREACHED";
      ctx.font = FONT_MONO_BOLD; const tw = ctx.measureText(tag).width + 14;
      drawTextPill(ctx, x + w / 2 - tw / 2, y - 14 - age * 26, tw, 18, 9, ripple.pass ? t.passBg : t.failBg, col, tag, x + w / 2 - tw / 2 + 7, y - 5 - age * 26, col, 1.2);
      ctx.restore();
    }
  }
  if (c.isSelected) drawCornerReticle(ctx, x, y, w, h, R, t.cardSelectedBorder);
  if (state.globalPlanes[0] && card.planes[0]?.visible) {
    const art = ce?.artifacts?.[0];
    let img: HTMLImageElement | undefined, cropRect: [number, number, number, number] | null = null;
    if (card.visual?.type === "media") img = state.imageCache.get(card.visual.asset);
    else if (card.visual?.type === "crop") { const src = state.doc.cards[card.visual.sourceCard]; if (src?.visual?.type === "media") img = state.imageCache.get(src.visual.asset); cropRect = card.visual.rect; }
    else if (art) img = state.imageCache.get(`art:${art.inputHash}:${art.index}`);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save(); ctx.globalAlpha *= card.planes[0].opacity; roundRect(ctx, x + 2, y + 34, w - 4, h - 36, R - 1); ctx.clip();
      if (cropRect) { const [u, v, cw, ch] = cropRect; ctx.drawImage(img, u * img.naturalWidth, v * img.naturalHeight, Math.max(1, cw * img.naturalWidth), Math.max(1, ch * img.naturalHeight), x + 2, y + 34, w - 4, h - 36); }
      else ctx.drawImage(img, x + 2, y + 34, w - 4, h - 36);
      ctx.restore();
    } else if (ce?.sketch || card.visual?.type === "sketch") {
      ctx.save(); ctx.globalAlpha *= card.planes[0].opacity * (ce?.sketch ? 0.92 : 0.45);
      const sx = x + 4, sy = y + 36, sw = Math.max(1, w - 8), sh = Math.max(1, h - 40);
      if (ce?.sketch) {
        const baseSk = (state.blinkActive || state.proposalPreviewActive) ? state.baselineSnap?.cards[card.id]?.sketch : null;
        if (baseSk) drawEvaluatedSketch(ctx, baseSk, sx, sy, sw, sh, t, true);
        drawEvaluatedSketch(ctx, ce.sketch, sx, sy, sw, sh, t, false);
      } else if (card.visual?.type === "sketch") drawSketchMarks(ctx, card.visual.marks, sx, sy, sw, sh);
      ctx.restore();
    }
  }
  let rightCursor = x + w - 10;
  const activeTabObj = activeTabOf(card, ce);
  const pushHeaderBadge = (kind: HitRegion["kind"], right: number, text: string, bg: string, fg: string, border?: string) => {
    const left = drawRightBadge(ctx, right, y + 17, text, bg, fg, border);
    c.hitRegions.push({ kind, cardId: card.id, rect: { x: left - 2, y: y + 8, width: right - left + 4, height: 18 } });
    return left;
  };
  if (card.muted || ce?.status.state === "muted") rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg, t.divider);
  else if (ce?.status.state === "pendingPlugin") rightCursor = pushHeaderBadge("runPlugin", rightCursor, "PLUG…", t.amberBg, t.amberFg, t.amberFg);
  else if (hasFail) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg, t.failFg);
  else if (hasErr) rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "ERR", t.failBg, t.failFg, t.failFg);
  else if (hasPass) { const guessN = ce?.gates.filter((g) => !g.muted && g.visualGrade === "guess").length ?? 0; rightCursor = drawRightBadge(ctx, rightCursor, y + 17, guessN ? `PASS · ${guessN}?` : "PASS", t.passBg, t.passFg); }
  if (activeTabObj?.fidelity.kind === "plugin" && ce?.status.state !== "pendingPlugin") rightCursor = pushHeaderBadge("runPlugin", rightCursor - 5, "PLUG", t.pillBg, t.accent, t.divider);
  if (card.data?.inlineCsv) rightCursor = pushHeaderBadge("csvBadge", rightCursor - 5, `CSV ${Math.max(0, card.data.inlineCsv.trim().split(/\r?\n/).length - 1)}r`, t.pillBg, t.inkSecondary, t.divider);
  const instMode = isInstrumentCard(card, ce, state.visualMode, state.expandedMathCards);
  if (card.model && card.visual?.type !== "view" && state.visualMode) {
    rightCursor = pushHeaderBadge("toggleFx", rightCursor - 5, "fx", instMode ? t.pillBg : t.overrideBg, instMode ? t.inkMuted : t.accent, instMode ? t.divider : t.accent);
  }
  if (card.visual?.type === "view" && (card.visual.viewKind.kind === "feasibleMap2D" || card.visual.viewKind.kind === "feasibleMap3D")) {
    rightCursor = pushHeaderBadge("mapAxes", rightCursor - 5, "Axes ↻", t.pillBg, t.accent, t.divider);
  }
  const isDegradedCount = c.effectiveActiveCount < card.count, countLabel = isDegradedCount ? `${c.effectiveActiveCount}/${card.count}×` : `${card.count}×`;
  let countX: number;
  if (isDegradedCount) countX = drawRightBadge(ctx, rightCursor - 5, y + 17, countLabel, amberChipBg, amberChipFg, amberChipBorder);
  else { ctx.font = FONT_MONO_BOLD; countX = rightCursor - 7 - ctx.measureText(countLabel).width; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText(countLabel, countX, y + 17); }
  c.hitRegions.push({ kind: "count", cardId: card.id, rect: { x: countX - 4, y: y + 8, width: rightCursor - countX + 2, height: 18 } });
  let titleLeftX = x + 11;
  const pipColor = hasFail || hasErr ? t.failFg : hasPass ? t.passFg : t.inkSubtle;
  if (domainCode) {
    ctx.font = FONT_KEYCAP; ctx.letterSpacing = "0.6px";
    const keyW = ctx.measureText(domainCode).width + 17;
    drawPill(ctx, titleLeftX, y + 9, keyW, 16, 4, t.pillBg, t.divider);
    ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX + 5, y + 15, 4, 4);
    ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText(domainCode, titleLeftX + 12, y + 17);
    ctx.letterSpacing = "0px"; titleLeftX += keyW + 8;
  } else { ctx.fillStyle = pipColor; ctx.fillRect(titleLeftX, y + 15, 4, 4); titleLeftX += 10; }
  ctx.font = FONT_SANS; ctx.fillStyle = t.ink; ctx.textBaseline = "middle";
  const displayTitle = card.model && card.model.tabs.length > 1 && activeTabObj ? activeTabObj.name : card.name;
  ctx.fillText(truncateToWidth(ctx, displayTitle, Math.max(40, countX - titleLeftX - 8)), titleLeftX, y + 17);
  c.hitRegions.push({ kind: "title", cardId: card.id, rect: { x: x + 8, y: y + 4, width: countX - x - 12, height: 26 } });
  drawDivider(ctx, x, y + 34, w, t.divider);
  let rSym = "", rollupShare: number | null = null;
  if (instMode && card.model && ce) {
    let rVal = 0, rUnit = "", rTot = 0;
    for (const [s, m] of Object.entries(card.model.symbols)) if (m.rollup) { const v = ce.symbols[s]?.value; const n = v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : 0; if (Number.isFinite(n) && n > 0 && v && "unit" in v && v.unit && v.unit !== "1") { rSym = s; rVal = n; rUnit = v.unit; break; } }
    if (rSym) {
      for (const oc of Object.values(state.doc.cards)) { if (!oc.model || oc.muted || state.snap.cards[oc.id]?.status.state === "muted") continue; const v = state.snap.cards[oc.id]?.symbols[rSym]?.value; const n = v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : 0; if (Number.isFinite(n) && n > 0 && v && "unit" in v && v.unit === rUnit) rTot += n; }
      if (rTot > rVal * 1.01) rollupShare = Math.min(1, rVal / rTot);
    }
  }
  if (state.globalPlanes[2] && card.planes[2]?.visible && card.model && card.visual?.type !== "view") {
    ctx.save(); ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    let curY = y + 34;
    if (card.model.tabs.length > 1) {
      const railH = 24, maxTabX = x + w - 6;
      ctx.save(); ctx.beginPath(); ctx.rect(x + 2, curY, w - 4, railH); ctx.clip();
      let tx = x + 12;
      for (const tabItem of card.model.tabs) {
        const active = tabItem.id === activeTabId;
        ctx.font = active ? FONT_SMALL_BOLD : FONT_SMALL;
        const tw = ctx.measureText(tabItem.name).width;
        ctx.fillStyle = active ? t.ink : t.inkMuted; ctx.textBaseline = "middle"; ctx.fillText(tabItem.name, tx, curY + railH / 2);
        if (active) { ctx.fillStyle = t.ink; ctx.fillRect(tx, curY + railH - 1.5, tw, 1.5); }
        const hitW = Math.min(tw + 8, maxTabX - (tx - 4));
        if (hitW > 4) c.hitRegions.push({ kind: "tab", cardId: card.id, tabId: tabItem.id, rect: { x: tx - 4, y: curY + 2, width: hitW, height: railH - 2 } });
        tx += tw + 14;
      }
      if ((c.isHovered || c.isSelected) && tx < maxTabX - 4) { ctx.font = FONT_SMALL_BOLD; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("+", tx, curY + railH / 2); }
      if (tx < maxTabX) c.hitRegions.push({ kind: "addTab", cardId: card.id, rect: { x: tx - 4, y: curY + 2, width: Math.min(18, maxTabX - tx + 4), height: railH - 2 } });
      ctx.restore(); drawDivider(ctx, x, curY + railH, w, t.divider); curY += railH + 6;
    } else curY += 6;
    if (ce?.status.state === "error") {
      const msg = ce.status.message || "Evaluation error";
      drawPill(ctx, x + 10, curY - 1, w - 20, 17, 4, t.failBg, t.failFg, 0.7);
      ctx.font = FONT_LINK_PILL; ctx.fillStyle = t.failFg; ctx.textBaseline = "middle";
      ctx.fillText(truncateToWidth(ctx, `! ${msg}`, w - 30), x + 15, curY + 7.5);
      c.hitRegions.push({ kind: "errorRow", cardId: card.id, text: msg, rect: { x: x + 10, y: curY - 1, width: w - 20, height: 17 } });
      curY += 22;
    }
    if (activeTabObj) {
      if (instMode && ce) {
        const derivedLine = [...activeTabObj.lines].reverse().find((l) => { const s = parseAssignSym(l); return s && !parseScrubLiteral(l) && ce.symbols[s]; });
        const heroSym = (derivedLine ? parseAssignSym(derivedLine) : null) ?? parseAssignSym(activeTabObj.lines[0] ?? "") ?? Object.keys(ce.symbols)[0];
        const heroEval = heroSym ? ce.symbols[heroSym] : undefined;
        const hasGauge = worstMargin !== null || card.count > 1 || rollupShare !== null;
        const cx = x + 31, cy = curY + 23, gr = 16.5, startA = Math.PI * 0.78, sweepA = Math.PI * 1.44;
        ctx.save(); ctx.lineCap = "round";
        if (hasGauge) {
          const arcFrac = worstMargin !== null ? Math.max(0.08, Math.min(1, (worstMargin + 40) / 140)) : card.count > 1 ? Math.max(0.08, c.effectiveActiveCount / card.count) : Math.max(0.06, rollupShare ?? 0);
          const arcCol = hasFail ? t.failFg : worstMargin !== null && worstMargin < 15 ? t.amberFg : hasPass ? t.passFg : card.count > 1 && isDegradedCount ? t.amberFg : rollupShare !== null && worstMargin === null && card.count <= 1 ? subsystemAccent(card.tags) : t.accent;
          ctx.beginPath(); ctx.arc(cx, cy, gr, startA, startA + sweepA); ctx.strokeStyle = t.gaugeTrack; ctx.lineWidth = 3.4; ctx.stroke();
          const endA = startA + sweepA * arcFrac;
          ctx.beginPath(); ctx.arc(cx, cy, gr, startA, endA);
          ctx.strokeStyle = arcCol; ctx.lineWidth = 3.4; if (dark) { ctx.shadowColor = arcCol; ctx.shadowBlur = 8; } ctx.stroke();
          ctx.shadowBlur = 0; ctx.font = FONT_MONO_BOLD; ctx.fillStyle = arcCol; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          const centerTxt = worstMargin !== null ? `${worstMargin >= 0 ? "+" : ""}${Math.round(worstMargin)}%` : card.count > 1 ? `${c.effectiveActiveCount}/${card.count}` : `${Math.round((rollupShare ?? 0) * 100)}%`;
          ctx.fillText(centerTxt, cx, cy + 1); ctx.textAlign = "left";
        }
        const textX = hasGauge ? x + 58 : x + 14;
        if (heroEval && heroSym) {
          const heroTxt = compactValueText(heroEval.formatted);
          ctx.font = '700 15px "JetBrains Mono Variable", ui-monospace, monospace'; ctx.fillStyle = t.ink; ctx.textBaseline = "middle";
          ctx.fillText(truncateToWidth(ctx, heroTxt, x + w - textX - 14), textX, curY + 16);
          const subTxt = rollupShare !== null && card.count <= 1 && worstMargin === null ? `${heroSym} · ${Math.round(rollupShare * 100)}% of total ${rSym}` : card.count > 1 ? `${heroSym} · ${c.effectiveActiveCount}/${card.count} active units` : heroSym;
          ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted;
          ctx.fillText(truncateToWidth(ctx, subTxt, x + w - textX - (card.count > 1 ? card.count * 12 + 18 : 14)), textX, curY + 34);
        }
        if (card.count > 1 && card.count <= 8) {
          for (let u = 0; u < Math.round(card.count); u++) {
            const online = u < Math.round(c.effectiveActiveCount), ux = x + w - 16 - (Math.round(card.count) - 1 - u) * 11, uy = curY + 34;
            ctx.beginPath(); ctx.arc(ux, uy, 3.6, 0, Math.PI * 2);
            if (online) { ctx.fillStyle = isDegradedCount ? t.amberFg : t.accent; ctx.fill(); } else { ctx.strokeStyle = t.inkSubtle; ctx.lineWidth = 1.3; ctx.stroke(); }
            c.hitRegions.push({ kind: "unitPip", cardId: card.id, lineIndex: u, rect: { x: ux - 5.5, y: uy - 5.5, width: 11, height: 11 } });
          }
        }
        if (hasGauge) {
          const firstTunIdx = activeTabObj.lines.findIndex((l) => { const s = parseAssignSym(l); return Boolean(s && parseScrubLiteral(l) && card.model?.symbols[s]?.lock !== "sacred"); });
          if (firstTunIdx >= 0) {
            const s = parseAssignSym(activeTabObj.lines[firstTunIdx]);
            if (s) c.hitRegions.push({ kind: "scrub", cardId: card.id, tabId: activeTabObj.id, lineIndex: firstTunIdx, symbol: s, rect: { x: cx - gr - 4, y: cy - gr - 4, width: gr * 2 + 8, height: gr * 2 + 8 } });
          }
        }
        ctx.restore();
        drawDivider(ctx, x + 10, curY + 46, w - 20, t.divider);
        curY += 52;
      } else if (activeTabObj.fidelity.kind === "linked" && activeTabObj.lines.length === 0) {
        const srcName = state.doc.cards[activeTabObj.fidelity.cardId]?.name ?? activeTabObj.fidelity.cardId;
        ctx.font = FONT_SMALL; ctx.fillStyle = t.inkMuted; ctx.textBaseline = "middle";
        ctx.fillText(truncateToWidth(ctx, `Linked ← ${srcName}`, w - 24), x + 12, curY + 7); curY += 18;
      }
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []), baseGateByLine = new Map(baseCe?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const definedSyms = new Set(activeTabObj.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)));
      const freeRhs = extractFreeRhsVars(activeTabObj.lines, definedSyms), boundSet = new Set(ce?.boundSymbols ?? []), incomingSyms = new Set<string>();
      for (const l of Object.values(state.doc.links)) {
        if (!l.muted && l.kind.type === "flow" && l.to.cardId === card.id) {
          const s = l.to.anchor === "symbol" ? l.to.symbol : l.from.anchor === "symbol" ? l.from.symbol : ""; if (s) incomingSyms.add(s);
        }
      }
      let deltaChipsDrawn = 0;
      const rowH = 25;
      for (let i = 0; i < activeTabObj.lines.length; i++) {
        const line = activeTabObj.lines[i], gate = gateByLine.get(i), errMsg = lineErrorOf(ce, line, i);
        const symName = parseAssignSym(line), symEval = symName ? ce?.symbols[symName] : undefined, baseSymEval = symName ? baseCe?.symbols[symName] : undefined;
        const meta = symName ? card.model.symbols[symName] : undefined, isSacred = meta?.lock === "sacred";
        const isLiteral = Boolean(parseScrubLiteral(line)), isBoundOverride = symName ? boundSet.has(symName) : false;
        if (instMode && !gate && !(isLiteral && !isSacred)) continue;
        const isLifted = !!(gate && (gate.muted || (state.liftedGate?.cardId === card.id && state.liftedGate?.gateKey === gate.gateKey)));
        const isLoadBearingGate = !!(gate && !isLifted && state.snap.loadBearing?.some((lb) => lb.cardId === card.id && lb.gateKey === gate.gateKey));
        if (gate) {
          ctx.save(); roundRect(ctx, x + 1, y + 1, w - 2, h - 2, R - 1); ctx.clip();
          ctx.fillStyle = isLifted ? t.pillBg : gate.pass ? t.passRowWash : t.failRowWash; ctx.fillRect(x + 1, curY - 2, w - 2, rowH + 9);
          ctx.fillStyle = t.divider; ctx.fillRect(x + 1, curY - 2, w - 2, 1); ctx.restore();
        }
        let badgeLeftX = x + w - 12;
        if (gate) {
          const margin = gate.marginPct != null ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%` : "";
          badgeLeftX = isLifted
            ? drawRightBadge(ctx, x + w - 10, curY + 9, "LIFTED", t.pillBg, t.inkMuted, t.pillBorder)
            : drawRightBadge(ctx, x + w - 10, curY + 9, `${gate.pass ? "✓" : "✕"}${margin}`, gate.pass ? t.passBg : t.failBg, gate.pass ? t.passFg : t.failFg);
          if (!isLifted && deltaAlpha > 0 && deltaChipsDrawn < 2) {
            const bg = baseGateByLine.get(i), dm = gate.marginPct != null && bg?.marginPct != null ? gate.marginPct - bg.marginPct : 0;
            if (Math.abs(dm) >= 0.5) { badgeLeftX = drawDeltaBadge(ctx, badgeLeftX - 2, curY + 9, `${dm > 0 ? "+" : "−"}${Math.abs(dm).toFixed(0)}%`, dm > 0 ? t.passBg : t.failBg, dm > 0 ? t.passFg : t.failFg, deltaAlpha, dark ? undefined : dm > 0 ? "rgba(17, 99, 56, 0.32)" : "rgba(180, 35, 24, 0.32)"); deltaChipsDrawn++; }
          }
          // Full-width living headroom meter with ISO 128 grade wall tick
          const gx = x + 12, gw = w - 24, gy = curY + 21, mp = gate.marginPct ?? (gate.pass ? 25 : -25), zeroX = gx + gw * 0.34;
          ctx.save();
          if (isLifted) ctx.globalAlpha = 0.3;
          drawPill(ctx, gx, gy, gw, 4.5, 2.2, t.gaugeTrack);
          const barCol = !gate.pass ? t.failFg : mp < 15 ? t.amberFg : t.passFg;
          if (mp >= 0) {
            const fw = Math.max(4, Math.min(1, mp / 100) * (gw - (zeroX - gx)));
            drawPill(ctx, zeroX, gy, fw, 4.5, 2.2, barCol);
          } else {
            const fw = Math.max(4, Math.min(1, Math.abs(mp) / 50) * (zeroX - gx));
            drawPill(ctx, zeroX - fw, gy, fw, 4.5, 2.2, barCol);
          }
          drawGateGradeTick(ctx, zeroX, gy, gate.visualGrade ?? "guess", t);
          if (isLoadBearingGate) {
            ctx.strokeStyle = t.amberFg; ctx.lineWidth = 1; ctx.setLineDash([1.5, 2]);
            ctx.beginPath(); ctx.moveTo(x + 12, curY + 15.5); ctx.lineTo(Math.max(x + 28, badgeLeftX - 6), curY + 15.5); ctx.stroke();
          }
          ctx.restore();
          if (state.hoveredGateRow?.cardId === card.id && state.hoveredGateRow.lineIndex === i) {
            const hint = isLifted ? "LIFTED" : "Alt+Hold lift · W grade"; ctx.font = `9px ${MONO_FAMILY}`;
            const hw = ctx.measureText(hint).width + 6; ctx.fillStyle = t.cardBg; ctx.fillRect(gx + gw - hw, gy - 4, hw, 12.5);
            ctx.fillStyle = t.inkMuted; ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillText(hint, gx + gw, gy + 2.5); ctx.textAlign = "left";
          }
          c.hitRegions.push({ kind: "gate", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, rect: { x: x + 8, y: curY - 1, width: w - 16, height: 30 } });
        } else if (symEval && symName) {
          const valChanged = state.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted), badgeLabel = isBoundOverride ? `● ${compact}` : compact;
          const leverDir = isLiteral && !isSacred ? state.failingLevers?.get(`${card.id}.${symName}`) : undefined;
          if (valChanged || isBoundOverride || (state.lens === "provenance" && isSacred)) {
            const useOverride = !valChanged && isBoundOverride;
            badgeLeftX = drawRightBadge(ctx, x + w - 11, curY + 9, badgeLabel, useOverride ? t.overrideBg : amberChipBg, useOverride ? t.overrideFg : amberChipFg, useOverride ? undefined : amberChipBorder);
          } else if (isLiteral && !isSacred) {
            const env = instMode ? state.knobEnvelopes?.get(`${card.id}.${symName}`) : undefined;
            const pw = Math.max(46, measureTelemetryValue(ctx, badgeLabel, true) + 16), px = x + w - 11 - pw;
            const v = symEval.value, num = v.kind === "scalar" ? v.value : v.kind === "ensemble" ? v.nominal : 0.5;
            const frac = num >= 0 && num <= 1 ? Math.max(0.08, Math.min(1, num)) : 0.24 + 0.58 * ((Math.log10(Math.abs(num) + 1) % 2) / 2);
            const fillCol = leverDir ? t.amberFg : t.accent;
            drawPill(ctx, px, curY + 1, pw, 16, 4.5, t.pillBg, leverDir ? t.amberFg : c.isHovered ? t.pillHoverBorder : t.pillBorder, leverDir ? 1.3 : 1);
            ctx.save(); roundRect(ctx, px + 0.5, curY + 1.5, pw - 1, 15, 4); ctx.clip();
            ctx.fillStyle = fillCol; ctx.globalAlpha = leverDir ? 0.24 : c.isHovered ? 0.22 : 0.13;
            ctx.fillRect(px, curY + 1, pw * frac, 16);
            ctx.globalAlpha = leverDir ? 0.85 : c.isHovered ? 0.7 : 0.45;
            ctx.fillRect(px + pw * frac - 1, curY + 2, 1.5, 14);
            if (v.kind === "ensemble" && Math.abs(v.nominal) > 1e-12 && v.p95 != null && v.p05 != null && v.p95 > v.p05) {
              const sw = Math.max(6, Math.min(pw * 0.45, ((v.p95 - v.p05) / Math.abs(v.nominal)) * pw * 0.5));
              ctx.globalAlpha = 0.75; ctx.fillRect(Math.max(px + 2, px + pw * frac - sw / 2), curY + 14.5, sw, 2);
            }
            ctx.restore();
            if (c.isHovered || leverDir) {
              ctx.fillStyle = leverDir ? t.amberFg : t.inkSubtle;
              ctx.fillRect(px + 4, curY + 6, 1.5, 1.5); ctx.fillRect(px + 4, curY + 10, 1.5, 1.5);
            }
            drawTelemetryValue(ctx, badgeLabel, x + w - 16, curY + 9, t, true);
            badgeLeftX = px - 2;
            if (leverDir) badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, leverDir === "up" ? "↑" : "↓", amberChipBg, amberChipFg, amberChipBorder) - 2;
            if (env && env.passMask.length >= 2) {
              const rw = Math.min(78, Math.max(40, badgeLeftX - (x + 68))), rx = badgeLeftX - rw - 4, ry = curY + 6.5, rh = 5;
              if (rw >= 38) {
                const n = env.passMask.length, cw = rw / n;
                ctx.save(); roundRect(ctx, rx, ry, rw, rh, 2.5); ctx.clip();
                for (let k = 0; k < n; k++) { ctx.fillStyle = env.passMask[k] ? t.passFg : t.failFg; ctx.globalAlpha = env.passMask[k] ? 0.55 : 0.7; ctx.fillRect(rx + k * cw, ry, cw + 0.6, rh); }
                ctx.restore();
                const pinX = rx + Math.max(0, Math.min(1, env.curFrac)) * rw;
                ctx.save(); ctx.beginPath(); ctx.arc(pinX, ry + rh / 2, 3.3, 0, Math.PI * 2);
                ctx.fillStyle = t.ink; ctx.fill(); ctx.strokeStyle = t.cardBg; ctx.lineWidth = 1.2; ctx.stroke(); ctx.restore();
                badgeLeftX = rx - 4;
              }
            }
          } else badgeLeftX = drawTelemetryValue(ctx, badgeLabel, x + w - 12, curY + 9, t) - 4;
          const valueLeftX = badgeLeftX;
          if (deltaAlpha > 0 && deltaChipsDrawn < 2 && !isLiteral && baseSymEval) {
            const deltaText = formatNumericDelta(symEval, baseSymEval);
            if (deltaText) { badgeLeftX = drawDeltaBadge(ctx, badgeLeftX - 3, curY + 9, deltaText, amberChipBg, amberChipFg, deltaAlpha, amberChipBorder); deltaChipsDrawn++; }
          }
          const residual = state.benchResiduals?.get(card.id)?.find((r) => r.symbol === symName);
          if (residual && Number.isFinite(residual.errorPct)) {
            const absErr = Math.abs(residual.errorPct);
            badgeLeftX = drawRightBadge(ctx, badgeLeftX - 3, curY + 9, `Δ ${residual.errorPct >= 0 ? "+" : ""}${residual.errorPct.toFixed(1)}%`, absErr <= 2 ? t.passBg : absErr <= 8 ? amberChipBg : t.failBg, absErr <= 2 ? t.passFg : absErr <= 8 ? amberChipFg : t.failFg, absErr > 2 && absErr <= 8 ? amberChipBorder : undefined) - 3;
          }
          if (isSacred) { drawTinyLock(ctx, badgeLeftX - 10, curY + 9, state.lens === "provenance" ? t.amberFg : t.inkMuted); badgeLeftX -= 13; }
          if (meta?.rollup) badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, meta.rollup === "sum" ? "Σ" : meta.rollup, t.pillBg, t.inkMuted, t.divider) - 2;
          if (meta?.scaleBy === "installedCount" && card.count > 1) badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, `×${card.count}`, t.pillBg, t.inkMuted, t.divider) - 2;
          else if (meta?.scaleBy === "activeCount" && (card.count > 1 || c.effectiveActiveCount !== card.count)) {
            const deg = c.effectiveActiveCount < card.count;
            badgeLeftX = drawRightBadge(ctx, badgeLeftX - 2, curY + 9, `×${c.effectiveActiveCount}`, deg ? amberChipBg : t.pillBg, deg ? amberChipFg : t.inkMuted, deg ? amberChipBorder : t.divider) - 2;
          }
          const valRect = { x: valueLeftX, y: curY, width: x + w - 11 - valueLeftX, height: 19 };
          if (!isSacred && isLiteral) c.hitRegions.push({ kind: "scrub", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: valRect });
          else if (!isLiteral) c.hitRegions.push({ kind: "valueXray", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: valRect });
          if (c.isHovered || c.isSelected) drawPortSocket(ctx, x + w, curY + 9, 3.5, c.isSelected ? t.accent : t.cardBg, t.accent, 1.4);
          c.hitRegions.push({ kind: "outHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: { x: x + w - 10, y: curY, width: 20, height: 19 } });
        }
        // Left-edge sockets: unbound RHS free variables (hollow amber) emitted BEFORE LHS sockets
        const frees = freeRhs.get(i) ?? [];
        frees.forEach((fs, k) => {
          const isUnbound = !incomingSyms.has(fs) && !boundSet.has(fs);
          if (!isUnbound && !c.isHovered) return;
          const sy = frees.length === 1 ? curY + 9 : curY + 4 + (k / (frees.length - 1)) * 12;
          drawRowSocket(ctx, x, sy, card.id, fs, state.draftLink, t, isUnbound);
          c.hitRegions.push({ kind: "inHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: fs, rect: { x: x - 10, y: sy - 9, width: 20, height: 18 } });
        });
        if (c.isHovered && symName) {
          if (!frees.length) drawRowSocket(ctx, x, curY + 9, card.id, symName, state.draftLink, t, false);
          c.hitRegions.push({ kind: "inHandle", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, symbol: symName, rect: { x: x - 10, y: curY, width: 20, height: 19 } });
        }
        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        drawEquationText(ctx, instMode && !gate && symName ? symName : line, x + 12, curY + 9, maxTextW, { theme: t, isError: Boolean(errMsg), isDerived: !isLiteral && !gate, isLiteral, isProvenance: state.lens === "provenance" });
        if (!gate) c.hitRegions.push({ kind: "line", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH } });
        curY += rowH + (gate ? 10 : 0);
        if (errMsg) {
          const ey = curY - 3;
          drawPill(ctx, x + 10, ey, w - 20, 15, 3.5, t.failBg, t.failFg, 0.65);
          ctx.font = FONT_LINK_PILL; ctx.fillStyle = t.failFg; ctx.textBaseline = "middle";
          ctx.fillText(truncateToWidth(ctx, `! ${errMsg}`, w - 30), x + 15, ey + 7.5);
          c.hitRegions.push({ kind: "errorRow", cardId: card.id, tabId: activeTabObj.id, lineIndex: i, text: errMsg, rect: { x: x + 10, y: ey, width: w - 20, height: 16 } });
          curY += 18;
        }
      }
      if (!instMode) for (const [sym, se] of extraCardSymbolRows(activeTabObj, ce, definedSyms)) {
        const valLeft = drawTelemetryValue(ctx, compactValueText(se.formatted), x + w - 12, curY + 9, t) - 4;
        ctx.fillStyle = activeTabObj.fidelity.kind === "plugin" ? t.accent : t.inkSecondary;
        drawFormattedMath(ctx, sym, x + 12, curY + 9, Math.max(40, valLeft - x - 18), FONT_MONO_SEMIBOLD);
        c.hitRegions.push({ kind: "valueXray", cardId: card.id, tabId: activeTabObj.id, symbol: sym, rect: { x: valLeft, y: curY, width: x + w - 11 - valLeft, height: 19 } });
        if (c.isHovered || c.isSelected) drawPortSocket(ctx, x + w, curY + 9, 3.5, c.isSelected ? t.accent : t.cardBg, t.accent, 1.4);
        c.hitRegions.push({ kind: "outHandle", cardId: card.id, tabId: activeTabObj.id, symbol: sym, rect: { x: x + w - 10, y: curY, width: 20, height: 19 } });
        curY += rowH;
      }
      if (c.isHovered || c.isSelected) { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle"; ctx.fillText("+ add equation", x + 12, curY + 5); }
      c.hitRegions.push({ kind: "addLine", cardId: card.id, tabId: activeTabObj.id, rect: { x: x + 8, y: curY - 2, width: 96, height: 18 } });
    }
    const activePlot = state.cardPlots.get(card.id) ?? axisSeriesToPlotData(card, ce, state.plotCursorX?.get(card.id));
    if (activePlot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, activePlot, t);
      c.hitRegions.push({ kind: "plot", cardId: card.id, symbol: activePlot.inputSymbol, rect: plotRect });
    }
    const pts = ce?.telemetry.sparkline ?? [];
    if (!activePlot && pts.length >= 2) {
      const sh = 14, sx = x + 12, sy = y + h - sh - 6, sw = w - 24;
      ctx.beginPath(); pts.forEach((v, idx) => { const px = sx + (idx / (pts.length - 1)) * sw, py = sy + sh - v * sh; if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.strokeStyle = t.accent; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ctx.restore();
  }
  if (card.visual?.type === "view" && state.globalPlanes[2] && card.planes[2]?.visible) {
    const vk = card.visual.viewKind;
    if (vk.kind === "feasibleMap2D") {
      const vx = x + 6, vy = y + 36, vw = Math.max(20, w - 12), vh = Math.max(20, h - 42), cached = state.viewMapCache?.get(card.id);
      if (cached) {
        ctx.save(); roundRect(ctx, vx, vy, vw, vh, 5); ctx.clip(); ctx.drawImage(cached.offscreen, vx, vy, vw, vh);
        const prop2 = state.proposalMap2DPoints?.get(card.id); if (prop2) drawMap2DProposal(ctx, vx, vy, vw, vh, cached.res, prop2.x, prop2.y);
        const cur = state.map2dCursors?.get(card.id); if (cur) drawMap2DCrosshair(ctx, vx, vy, vw, vh, cached.res, cur.x, cur.y);
        const hov = state.hoveredMapWall; if (hov?.cardId === card.id) drawMap2DSoleHatch(ctx, vx, vy, vw, vh, cached.res, hov.gateIndex, t.ink);
        ctx.restore();
      } else { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("Feasible map unavailable", vx + vw / 2, vy + vh / 2); ctx.textAlign = "left"; }
      c.hitRegions.push({ kind: "map2d", cardId: card.id, rect: { x: vx, y: vy, width: vw, height: vh } });
      for (const p of cached?.pills ?? []) c.hitRegions.push({ kind: "mapWall", cardId: card.id, gateIndex: p.gateIndex, rect: { x: vx + p.x * vw, y: vy + p.y * vh, width: p.w * vw, height: p.h * vh } });
    } else if (vk.kind === "feasibleMap3D") {
      const vx = x + 6, vy = y + 36, vw = Math.max(20, w - 12), vh = Math.max(20, h - 42), cached = state.viewMap3DCache?.get(card.id);
      if (cached) {
        const ang = state.map3dAngles?.get(card.id) ?? { yaw: -0.62, pitch: 0.44 };
        drawMap3DVolume(ctx, vx, vy, vw, vh, cached.res, ang.yaw, ang.pitch, t, state.proposalMap3DPoints?.get(card.id));
      } else { ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSubtle; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("3D volume requires ≥3 knobs", vx + vw / 2, vy + vh / 2); ctx.textAlign = "left"; }
      c.hitRegions.push({ kind: "map3d", cardId: card.id, rect: { x: vx, y: vy, width: vw, height: vh } });
    } else if (vk.kind === "pareto") {
      const cached = state.viewParetoCache?.get(card.id);
      if (cached) drawParetoViewCard(ctx, x, y, w, h, cached.res, t);
    } else if (vk.kind === "tornado") {
      const cached = state.viewTornadoCache?.get(card.id);
      if (cached) drawTornadoViewCard(ctx, x, y, w, h, cached.res, t);
    } else if (vk.kind === "blueprint2D") drawSankeyViewCard(ctx, x, y, w, h, state.doc, state.snap, t, card, c.hitRegions);
  }
  if (state.globalPlanes[1] && card.planes[1]?.visible && card.markup.length > 0) drawCardMarkup(ctx, card.markup, x, y, w, Math.max(1, h), card.planes[1].opacity);
  if (c.isSelected || c.isHovered) {
    drawResizeGrip(ctx, x, y, w, h, t.inkSubtle, card.id, c.hitRegions);
    if (card.model && card.visual?.type !== "view" && !state.draftLink) {
      const ex = x + w + 16, ey = y + h * 0.5;
      ctx.save(); ctx.beginPath(); ctx.arc(ex, ey, 9, 0, Math.PI * 2); ctx.fillStyle = t.cardBg; ctx.fill(); ctx.strokeStyle = t.accent; ctx.lineWidth = 1.3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex - 3.5, ey); ctx.lineTo(ex + 3.5, ey); ctx.moveTo(ex, ey - 3.5); ctx.lineTo(ex, ey + 3.5); ctx.strokeStyle = t.accent; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.stroke(); ctx.restore();
      c.hitRegions.push({ kind: "extrude", cardId: card.id, rect: { x: ex - 12, y: ey - 12, width: 24, height: 24 } });
    }
  }
}

function drawCardMarkup(ctx: CanvasRenderingContext2D, strokes: Card["markup"], x: number, y: number, w: number, h: number, opacity: number): void {
  ctx.save(); ctx.globalAlpha *= opacity; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    ctx.beginPath(); s.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(x + p.u * w, y + p.v * h) : ctx.lineTo(x + p.u * w, y + p.v * h)));
    ctx.strokeStyle = s.color; ctx.lineWidth = s.width; ctx.stroke();
  }
  ctx.restore();
}

function drawResizeGrip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, cardId: string, hitRegions: HitRegion[]): void {
  ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath();
  ctx.moveTo(x + w - 9, y + h - 3); ctx.lineTo(x + w - 3, y + h - 9); ctx.moveTo(x + w - 5, y + h - 3); ctx.lineTo(x + w - 3, y + h - 5); ctx.stroke();
  hitRegions.push({ kind: "resize", cardId, rect: { x: x + w - 14, y: y + h - 14, width: 16, height: 16 } });
}

function drawEvaluatedSketch(ctx: CanvasRenderingContext2D, sk: NonNullable<CardEval["sketch"]>, x: number, y: number, w: number, h: number, t: ThemePalette, ghost: boolean): void {
  const iso = Math.min(w, h);
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (ghost) ctx.globalAlpha *= 0.24;
  for (const p of sk.primitives) {
    ctx.strokeStyle = p.color; ctx.fillStyle = p.color;
    if (p.kind === "polyline" && p.points.length >= 2) {
      ctx.lineWidth = p.width; ctx.setLineDash(ghost || p.dashed ? [5, 4] : []);
      ctx.beginPath(); p.points.forEach(([u, v], i) => (i === 0 ? ctx.moveTo(x + u * w, y + v * h) : ctx.lineTo(x + u * w, y + v * h)));
      if (p.closed) ctx.closePath();
      if (p.fillAlpha > 0 && !ghost) { ctx.save(); ctx.globalAlpha *= p.fillAlpha; ctx.fill(); ctx.restore(); }
      ctx.stroke(); ctx.setLineDash([]);
      if (p.arrowEnd && !ghost) { const a = p.points[p.points.length - 2], b = p.points[p.points.length - 1]; drawArrowhead(ctx, x + b[0] * w, y + b[1] * h, Math.atan2((b[1] - a[1]) * h, (b[0] - a[0]) * w), 7, 0.45); }
      if (p.arrowStart && !ghost) { const a = p.points[1], b = p.points[0]; drawArrowhead(ctx, x + b[0] * w, y + b[1] * h, Math.atan2((b[1] - a[1]) * h, (b[0] - a[0]) * w), 7, 0.45); }
    } else if (p.kind === "rect") {
      const rx = x + p.u * w, ry = y + p.v * h, rw = p.w * w, rh = p.h * h;
      if (p.fillFrac > 0 && !ghost) { ctx.save(); ctx.globalAlpha *= 0.26; ctx.fillRect(rx, ry + rh * (1 - p.fillFrac), rw, rh * p.fillFrac); ctx.restore(); }
      ctx.lineWidth = p.width; ctx.setLineDash(ghost || p.dashed ? [5, 4] : []); ctx.strokeRect(rx, ry, rw, rh); ctx.setLineDash([]);
    } else if (p.kind === "circle") {
      const cx = x + p.cu * w, cy = y + p.cv * h, r = Math.max(0.8, p.rIso * iso);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      if (p.fillAlpha > 0 && !ghost) { ctx.save(); ctx.globalAlpha *= p.fillAlpha; ctx.fill(); ctx.restore(); }
      ctx.lineWidth = p.width; ctx.setLineDash(ghost || p.dashed ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
    } else if (p.kind === "arc") {
      ctx.beginPath(); ctx.arc(x + p.cu * w, y + p.cv * h, Math.max(0.8, p.rIso * iso), p.startRad, p.endRad);
      ctx.lineWidth = p.width; ctx.setLineDash(ghost || p.dashed ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
    } else if (p.kind === "text" && !ghost) {
      ctx.font = FONT_SMALL_BOLD; ctx.textBaseline = "middle"; ctx.fillText(p.text, x + p.u * w, y + p.v * h);
    } else if (p.kind === "dimCallout" && !ghost) {
      const x1 = x + p.u1 * w, y1 = y + p.v1 * h, x2 = x + p.u2 * w, y2 = y + p.v2 * h, ang = Math.atan2(y2 - y1, x2 - x1), nx = -Math.sin(ang) * 4.5, ny = Math.cos(ang) * 4.5;
      if (p.uncertaintyFrac && p.uncertaintyFrac > 0) {
        const dx = (x2 - x1) * p.uncertaintyFrac * 0.5, dy = (y2 - y1) * p.uncertaintyFrac * 0.5;
        ctx.save(); ctx.globalAlpha *= 0.34; ctx.lineWidth = 4.5; ctx.beginPath();
        ctx.moveTo(x1 - dx, y1 - dy); ctx.lineTo(x1 + dx, y1 + dy); ctx.moveTo(x2 - dx, y2 - dy); ctx.lineTo(x2 + dx, y2 + dy); ctx.stroke(); ctx.restore();
      }
      ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.moveTo(x1 - nx, y1 - ny); ctx.lineTo(x1 + nx, y1 + ny); ctx.moveTo(x2 - nx, y2 - ny); ctx.lineTo(x2 + nx, y2 + ny); ctx.stroke();
      ctx.font = FONT_LINK_PILL; const lw = ctx.measureText(p.label).width + 10, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      drawTextPill(ctx, mx - lw / 2, my - 7.5, lw, 15, 4, t.cardBg, p.color, p.label, mx - lw / 2 + 5, my, p.color, 0.9);
    } else if (p.kind === "stopMarker" && !ghost) {
      const sx = x + p.u * w, sy = y + p.v * h;
      ctx.beginPath(); ctx.arc(sx, sy, 4.2, 0, Math.PI * 2); ctx.fill();
      ctx.font = FONT_LINK_PILL; const lw = ctx.measureText(p.label).width + 10;
      drawTextPill(ctx, sx - lw / 2, sy - 22, lw, 15, 4, t.failBg, p.color, p.label, sx - lw / 2 + 5, sy - 14.5, p.color, 1);
    }
  }
  ctx.restore();
}

function drawSketchMarks(ctx: CanvasRenderingContext2D, marks: SketchMark[], x: number, y: number, w: number, h: number): void {
  const num = (v: number | string) => (typeof v === "number" ? v : 0);
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const m of marks) {
    if (m.shape === "group" || m.shape === "dimension" || m.shape === "arc" || m.shape === "path" || m.shape === "sampledCurve") continue;
    ctx.strokeStyle = m.color; ctx.fillStyle = m.color;
    if (m.shape === "pen" && m.points.length >= 2) { ctx.beginPath(); m.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(x + p.u * w, y + p.v * h) : ctx.lineTo(x + p.u * w, y + p.v * h))); ctx.lineWidth = m.width; ctx.stroke(); }
    else if (m.shape === "line") { ctx.beginPath(); ctx.moveTo(x + num(m.u1) * w, y + num(m.v1) * h); ctx.lineTo(x + num(m.u2) * w, y + num(m.v2) * h); ctx.lineWidth = m.width; ctx.stroke(); }
    else if (m.shape === "rect") { ctx.lineWidth = m.width; ctx.strokeRect(x + num(m.u) * w, y + num(m.v) * h, num(m.w) * w, num(m.h) * h); }
    else if (m.shape === "circle") { ctx.beginPath(); ctx.arc(x + num(m.cu) * w, y + num(m.cv) * h, Math.max(0.5, num(m.r) * Math.min(w, h)), 0, Math.PI * 2); ctx.lineWidth = m.width; ctx.stroke(); }
    else if (m.shape === "text") { ctx.font = FONT_SANS; ctx.textBaseline = "top"; ctx.fillText(m.text, x + num(m.u) * w, y + num(m.v) * h); }
  }
  ctx.restore();
}

function drawSketchCard(ctx: CanvasRenderingContext2D, state: RenderState, t: ThemePalette, card: Card, h: number, isSelected: boolean, isHovered: boolean, hitRegions: HitRegion[], inputs?: Array<{ linkId: string; label: string; y: number; color: string }>): void {
  if (!state.globalPlanes[1] || !card.planes[1]?.visible) return;
  const { x, y, width: w } = card.bounds, ce = state.snap.cards[card.id], hasInputs = Boolean(inputs && inputs.length > 0);
  const railW = hasInputs ? Math.min(118, Math.max(104, w * 0.30)) : 0;
  if (hasInputs) {
    ctx.save(); roundRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = t.cardBg; ctx.globalAlpha *= 0.52; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = t.cardBorder; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + railW, y + 8); ctx.lineTo(x + railW, y + h - 8); ctx.strokeStyle = t.divider; ctx.stroke();
    ctx.font = FONT_KEYCAP; ctx.fillStyle = t.inkSubtle; ctx.textBaseline = "middle";
    ctx.fillText("INPUTS", x + 12, y + 20);
    ctx.font = FONT_SMALL; ctx.fillStyle = t.inkSecondary;
    for (const inp of inputs!) ctx.fillText(truncateToWidth(ctx, inp.label, railW - 18), x + 12, inp.y);
    ctx.restore();
  }
  const sx = x + railW + (hasInputs ? 4 : 0), sw = Math.max(1, w - railW - (hasInputs ? 8 : 0));
  if (ce?.sketch) {
    ctx.save(); ctx.globalAlpha *= card.planes[1].opacity;
    const baseSk = (state.blinkActive || state.proposalPreviewActive) ? state.baselineSnap?.cards[card.id]?.sketch : null;
    if (baseSk) drawEvaluatedSketch(ctx, baseSk, sx, y, sw, h, t, true);
    drawEvaluatedSketch(ctx, ce.sketch, sx, y, sw, h, t, false);
    ctx.restore();
  } else if (card.visual?.type === "sketch") {
    ctx.save(); ctx.globalAlpha *= card.planes[1].opacity; drawSketchMarks(ctx, card.visual.marks, sx, y, sw, h); ctx.restore();
  }
  if (card.markup.length > 0) drawCardMarkup(ctx, card.markup, x, y, w, h, card.planes[1].opacity);
  const isEditing = state.editingSketchCardId === card.id;
  if (ce?.sketch?.handles?.length) {
    const showLbl = isSelected || isHovered || isEditing;
    for (const hd of ce.sketch.handles) {
      const hx = sx + hd.u * sw, hy = y + hd.v * h, r = showLbl ? 5.2 : 3.8;
      ctx.save(); ctx.globalAlpha = showLbl ? 0.98 : 0.65;
      ctx.translate(hx, hy); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = t.bg; ctx.fillRect(-(r + 1.4), -(r + 1.4), (r + 1.4) * 2, (r + 1.4) * 2);
      ctx.fillStyle = t.accent; ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();
      if (showLbl) {
        const tag = `${hd.axis === "y" ? "↕" : "↔"} ${hd.label}`;
        ctx.font = FONT_LINK_PILL; const tw = ctx.measureText(tag).width + 8;
        drawTextPill(ctx, hx + 8, hy - 8, tw, 15, 4, t.cardBg, t.accent, tag, hx + 12, hy - 0.5, t.accent, 0.9);
      }
      hitRegions.push({ kind: "sketchHandle", cardId: card.id, symbol: hd.symbol, text: hd.label, handle: hd, rect: { x: hx - 10, y: hy - 10, width: 20, height: 20 } });
    }
  }
  if (isSelected || isHovered || isEditing) {
    ctx.save(); ctx.setLineDash(isSelected || isEditing ? [] : [4, 3]); roundRect(ctx, x, y, w, h, 8);
    ctx.strokeStyle = isEditing && state.xrayModifierGroupId ? "#38bdf8" : isSelected || isEditing ? t.cardSelectedBorder : t.inkSubtle;
    ctx.lineWidth = isEditing ? 1.8 : isSelected ? 1.4 : 1; ctx.stroke(); ctx.setLineDash([]);
    if (isSelected || isEditing) { drawCornerReticle(ctx, x, y, w, h, 8, t.cardSelectedBorder); drawResizeGrip(ctx, x, y, w, h, t.inkSubtle, card.id, hitRegions); }
    ctx.restore();
  }
}
