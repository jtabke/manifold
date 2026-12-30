import type {
  Card,
  CardEval,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  LinkEval,
  Point2D,
  Rect,
  SymbolEval,
} from "../engine/generated/index.ts";

export type ShadingLens = "schematic" | "margin" | "provenance" | "time";
export type ThemeMode = "light" | "dark";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface HitRegion {
  kind:
    | "title"
    | "count"
    | "tab"
    | "addTab"
    | "line"
    | "addLine"
    | "scrub"
    | "gate"
    | "outHandle"
    | "inHandle"
    | "resize"
    | "link"
    | "plot";
  cardId: string;
  tabId?: string;
  linkId?: string;
  lineIndex?: number;
  symbol?: string;
  rect: Rect; // world space
}

export interface CardPlotData {
  inputCardId: string;
  inputSymbol: string;
  inputUnit: string;
  outputLabel: string;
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

export interface DraftLinkState {
  fromCardId: string;
  fromSymbol: string;
  startWorld: Point2D;
  cursorWorld: Point2D;
  snappedTarget?: { cardId: string; symbol: string; point: Point2D } | null;
}

export interface ProbeHudState {
  worldX: number;
  worldY: number;
  title: string;
  lines: string[];
  sensitivities?: { label: string; elasticity: number }[];
  ensemble?: { min: number; nominal: number; max: number; draws: number[] };
}

export interface GrabAxisState {
  axis: "none" | "x" | "y";
  originWorld: Point2D;
}

export interface AlignGuides {
  x?: number;
  y?: number;
}

export interface RenderState {
  doc: Document;
  snap: EvaluatedSnapshot;
  baselineSnap: EvaluatedSnapshot | null; // present during Space Blink-Compare or Case Hover Preview
  camera: Camera;
  theme: ThemeMode;
  selectedCardIds: Set<string>;
  selectedLinkId: string | null;
  hoveredCardId: string | null;
  impact: ImpactGraph | null;
  activeTag: string | null;
  globalPlanes: [boolean, boolean, boolean];
  lens: ShadingLens;
  blinkActive: boolean;
  marquee: Rect | null;
  draftLink: DraftLinkState | null;
  grabAxis: GrabAxisState | null;
  alignGuides: AlignGuides | null;
  proposalCardIds: Set<string>;
  cardPlots: Map<string, CardPlotData>;
  pieMenu: PieMenuState | null;
  probe: ProbeHudState | null;
  scrubLabel: string | null;
  imageCache: Map<string, HTMLImageElement>;
}

interface ThemePalette {
  bg: string;
  dotMinor: string;
  gridMajor: string;
  cardBg: string;
  cardBgBlink: string;
  cardHeaderBg: string;
  cardBorder: string;
  cardSelectedBorder: string;
  cardShadow: string;
  cardSelectedShadow: string;
  divider: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  inkSubtle: string;
  pillBg: string;
  pillBorder: string;
  pillHoverBorder: string;
  badgeNeutralBg: string;
  badgeNeutralFg: string;
  passBg: string;
  passFg: string;
  passRowWash: string;
  failBg: string;
  failFg: string;
  failRowWash: string;
  amberBg: string;
  amberFg: string;
  overrideBg: string;
  overrideFg: string;
  accent: string;
  linkDefault: string;
  linkPillBg: string;
  plotBg: string;
  plotGrid: string;
  gaugeTrack: string;
}

const LIGHT_THEME: ThemePalette = {
  bg: "#f3f2ed",
  dotMinor: "rgba(24, 24, 27, 0.14)",
  gridMajor: "rgba(24, 24, 27, 0.045)",
  cardBg: "#ffffff",
  cardBgBlink: "#fffbeb",
  cardHeaderBg: "#faf9f5",
  cardBorder: "rgba(24, 24, 27, 0.12)",
  cardSelectedBorder: "#18181b",
  cardShadow: "rgba(15, 23, 42, 0.06)",
  cardSelectedShadow: "rgba(15, 23, 42, 0.14)",
  divider: "rgba(24, 24, 27, 0.075)",
  ink: "#18181b",
  inkSecondary: "#3f3f46",
  inkMuted: "#71717a",
  inkSubtle: "#a1a1aa",
  pillBg: "#f8f7f3",
  pillBorder: "rgba(24, 24, 27, 0.14)",
  pillHoverBorder: "#0284c7",
  badgeNeutralBg: "#f1f0ea",
  badgeNeutralFg: "#52525b",
  passBg: "#dcfce7",
  passFg: "#15803d",
  passRowWash: "rgba(22, 163, 74, 0.055)",
  failBg: "#fee2e2",
  failFg: "#dc2626",
  failRowWash: "rgba(220, 38, 38, 0.065)",
  amberBg: "#fef3c7",
  amberFg: "#b45309",
  overrideBg: "#e0f2fe",
  overrideFg: "#0369a1",
  accent: "#0284c7",
  linkDefault: "#71717a",
  linkPillBg: "#ffffff",
  plotBg: "#faf9f5",
  plotGrid: "rgba(24, 24, 27, 0.07)",
  gaugeTrack: "#e7e5dd",
};

const DARK_THEME: ThemePalette = {
  bg: "#0f1117",
  dotMinor: "rgba(255, 255, 255, 0.1)",
  gridMajor: "rgba(255, 255, 255, 0.032)",
  cardBg: "#171b26",
  cardBgBlink: "#241f14",
  cardHeaderBg: "#1d2230",
  cardBorder: "rgba(255, 255, 255, 0.1)",
  cardSelectedBorder: "#38bdf8",
  cardShadow: "rgba(0, 0, 0, 0.35)",
  cardSelectedShadow: "rgba(56, 189, 248, 0.22)",
  divider: "rgba(255, 255, 255, 0.07)",
  ink: "#f1f5f9",
  inkSecondary: "#cbd5e1",
  inkMuted: "#8b95a7",
  inkSubtle: "#556075",
  pillBg: "#121620",
  pillBorder: "rgba(255, 255, 255, 0.14)",
  pillHoverBorder: "#38bdf8",
  badgeNeutralBg: "rgba(255, 255, 255, 0.08)",
  badgeNeutralFg: "#cbd5e1",
  passBg: "rgba(34, 197, 94, 0.18)",
  passFg: "#4ade80",
  passRowWash: "rgba(34, 197, 94, 0.08)",
  failBg: "rgba(239, 68, 68, 0.22)",
  failFg: "#f87171",
  failRowWash: "rgba(239, 68, 68, 0.1)",
  amberBg: "rgba(245, 158, 11, 0.2)",
  amberFg: "#fbbf24",
  overrideBg: "rgba(56, 189, 248, 0.18)",
  overrideFg: "#38bdf8",
  accent: "#38bdf8",
  linkDefault: "#64748b",
  linkPillBg: "#1d2230",
  plotBg: "#11151f",
  plotGrid: "rgba(255, 255, 255, 0.06)",
  gaugeTrack: "rgba(255, 255, 255, 0.1)",
};

const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SMALL = '500 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SMALL_BOLD = '600 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_MONO = '400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
const FONT_MONO_SEMIBOLD = '600 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
const FONT_MONO_ITALIC = 'italic 400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
const FONT_MONO_BOLD = '600 10.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';

export const LITERAL_SCRUB_RE =
  /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(:=|=)\s*(-?[\d.]+(?:[eE][+-]?\d+)?)(?:\s*(±|\+-)\s*([\d.]+%?))?\s*([A-Za-z°/%^*0-9\s]*)$/;

interface PortAnchors {
  out: Map<string, Point2D>;
  in: Map<string, Point2D>;
}

function subsystemAccent(tags: string[]): string {
  if (tags.includes("thermal")) return "#06b6d4";
  if (tags.includes("power")) return "#f59e0b";
  if (tags.includes("habitat")) return "#6366f1";
  return "#64748b";
}

export function computeCardHeight(
  card: Card,
  ce: CardEval | undefined,
  hasPlot = false,
): number {
  let h = 42;
  if (card.model) {
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
    if (card.model.tabs.length > 0) h += 25;
    if (tab) h += tab.lines.length * 25 + 16;
    if (ce?.telemetry.sparkline && ce.telemetry.sparkline.length >= 2) h += 24;
  }
  if (hasPlot) h += 96;
  return Math.max(card.bounds.height, h);
}

/**
 * Immediate-mode Canvas2D renderer: dual Light/Dark themes, subsystem-accented Card anatomy,
 * underline tab rails, syntax-highlighted equations, inline margin gauges, and live Sweep Plots.
 */
export function renderCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: RenderState,
): HitRegion[] {
  const { doc, snap, camera } = state;
  const theme = state.theme === "dark" ? DARK_THEME : LIGHT_THEME;
  const hitRegions: HitRegion[] = [];

  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);
  drawDraftingGrid(ctx, width, height, camera, theme);

  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  // Figma-style magnetic alignment guides during move/grab
  if (state.alignGuides) {
    ctx.save();
    ctx.strokeStyle = "#ec4899";
    ctx.lineWidth = 1 / camera.zoom;
    ctx.setLineDash([4 / camera.zoom, 3 / camera.zoom]);
    if (state.alignGuides.x !== undefined) {
      ctx.beginPath();
      ctx.moveTo(state.alignGuides.x, -5000);
      ctx.lineTo(state.alignGuides.x, 5000);
      ctx.stroke();
    }
    if (state.alignGuides.y !== undefined) {
      ctx.beginPath();
      ctx.moveTo(-5000, state.alignGuides.y);
      ctx.lineTo(5000, state.alignGuides.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Axis lock guide lines during Blender G-grab
  if (state.grabAxis && state.grabAxis.axis !== "none") {
    ctx.save();
    ctx.lineWidth = 1.2 / camera.zoom;
    ctx.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
    if (state.grabAxis.axis === "x") {
      ctx.strokeStyle = "#ef4444";
      ctx.beginPath();
      ctx.moveTo(state.grabAxis.originWorld.x - 5000, state.grabAxis.originWorld.y);
      ctx.lineTo(state.grabAxis.originWorld.x + 5000, state.grabAxis.originWorld.y);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "#22c55e";
      ctx.beginPath();
      ctx.moveTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y - 5000);
      ctx.lineTo(state.grabAxis.originWorld.x, state.grabAxis.originWorld.y + 5000);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Precompute per-card symbol port anchors
  const portAnchors = new Map<string, PortAnchors>();
  for (const card of Object.values(doc.cards)) {
    portAnchors.set(card.id, computeCardPortAnchors(card, snap.cards[card.id]));
  }

  const linkEvalMap = new Map<string, LinkEval>();
  for (const le of snap.links) linkEvalMap.set(le.linkId, le);

  const upstreamSet = new Set(state.impact?.upstream ?? []);
  const downstreamSet = new Set(state.impact?.downstream ?? []);
  const focusId = state.impact?.focusCardId ?? null;

  // 1. Paint Bezier Links anchored to exact symbol rows
  for (const link of Object.values(doc.links)) {
    const fromCard = doc.cards[link.from.cardId];
    const toCard = doc.cards[link.to.cardId];
    if (!fromCard || !toCard) continue;

    const fromH = computeCardHeight(fromCard, snap.cards[fromCard.id], state.cardPlots.has(fromCard.id));
    const toH = computeCardHeight(toCard, snap.cards[toCard.id], state.cardPlots.has(toCard.id));
    const start =
      (link.from.anchor === "symbol" &&
        portAnchors.get(fromCard.id)?.out.get(link.from.symbol)) || {
        x: fromCard.bounds.x + fromCard.bounds.width,
        y: fromCard.bounds.y + fromH * 0.5,
      };
    const end =
      (link.to.anchor === "symbol" &&
        portAnchors.get(toCard.id)?.in.get(link.to.symbol)) || {
        x: toCard.bounds.x,
        y: toCard.bounds.y + toH * 0.5,
      };
    const handle = Math.max(48, Math.min(220, Math.abs(end.x - start.x) * 0.45));
    const cp1 = { x: start.x + handle, y: start.y };
    const cp2 = { x: end.x - handle, y: end.y };
    const midpoint = {
      x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
      y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
    };

    const le = linkEvalMap.get(link.id);
    const isLinkSelected = state.selectedLinkId === link.id;
    const isHighlighted =
      isLinkSelected ||
      (focusId !== null &&
        (fromCard.id === focusId ||
          toCard.id === focusId ||
          upstreamSet.has(fromCard.id) ||
          downstreamSet.has(toCard.id)));
    const dimByFocus = focusId !== null && !isHighlighted;
    const dimByTag =
      state.activeTag !== null &&
      !cardHasTag(fromCard, state.activeTag) &&
      !cardHasTag(toCard, state.activeTag);

    ctx.save();
    ctx.globalAlpha = dimByFocus || dimByTag ? 0.14 : link.muted ? 0.32 : 0.96;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, end.x, end.y);

    let stroke = theme.linkDefault;
    if (isLinkSelected) stroke = theme.ink;
    else if (le?.status === "unit-mismatch" || le?.status === "error" || le?.status === "cycle") {
      stroke = theme.failFg;
    } else if (focusId && (toCard.id === focusId || upstreamSet.has(fromCard.id))) {
      stroke = "#f59e0b";
    } else if (focusId && (fromCard.id === focusId || downstreamSet.has(toCard.id))) {
      stroke = theme.accent;
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = isLinkSelected ? 2.6 : isHighlighted ? 2.0 : 1.4;
    if (link.muted) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Precision port dot & directional arrowhead
    ctx.fillStyle = stroke;
    ctx.beginPath();
    ctx.arc(start.x, start.y, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - 6.5, end.y - 3.3);
    ctx.lineTo(end.x - 6.5, end.y + 3.3);
    ctx.closePath();
    ctx.fill();

    const label = le && le.formatted && le.formatted !== "—" ? compactValueText(le.formatted) : "·";
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(label).width;
    const pw = Math.max(24, tw + 12);
    const ph = 18;
    const px = midpoint.x - pw / 2;
    const py = midpoint.y - ph / 2;
    roundRect(ctx, px, py, pw, ph, 9);
    ctx.fillStyle = isLinkSelected
      ? theme.ink
      : le?.status === "unit-mismatch"
        ? theme.failBg
        : theme.linkPillBg;
    ctx.fill();
    ctx.strokeStyle = isLinkSelected ? theme.ink : theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = isLinkSelected
      ? theme.cardBg
      : le?.status === "unit-mismatch"
        ? theme.failFg
        : theme.ink;
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + 6, py + ph / 2 + 0.5);

    hitRegions.push({
      kind: "link",
      cardId: fromCard.id,
      linkId: link.id,
      rect: { x: px - 4, y: py - 4, width: pw + 8, height: ph + 8 },
    });
    ctx.restore();
  }

  // 1b. Draft wire being dragged
  if (state.draftLink) {
    const dl = state.draftLink;
    const targetPt = dl.snappedTarget?.point ?? dl.cursorWorld;
    const handle = Math.max(48, Math.abs(targetPt.x - dl.startWorld.x) * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dl.startWorld.x, dl.startWorld.y);
    ctx.bezierCurveTo(
      dl.startWorld.x + handle,
      dl.startWorld.y,
      targetPt.x - handle,
      targetPt.y,
      targetPt.x,
      targetPt.y,
    );
    ctx.strokeStyle = dl.snappedTarget ? theme.passFg : theme.accent;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Paint Unified 3-Plane Cards
  for (const card of Object.values(doc.cards)) {
    const ce = snap.cards[card.id];
    const baseCe = state.baselineSnap?.cards[card.id];
    const isSelected = state.selectedCardIds.has(card.id);
    const isHovered = state.hoveredCardId === card.id || Boolean(state.draftLink);
    const isUpstream = upstreamSet.has(card.id);
    const isDownstream = downstreamSet.has(card.id);
    const dimByFocus =
      focusId !== null && card.id !== focusId && !isUpstream && !isDownstream;
    const dimByTag = state.activeTag !== null && !cardHasTag(card, state.activeTag);

    const blinkChanged = state.blinkActive && cardChangedFromBaseline(ce, baseCe);
    const dimByBlink = state.blinkActive && !blinkChanged;

    ctx.save();
    let cardAlpha = 1.0;
    if (dimByTag) cardAlpha = 0.14;
    else if (dimByFocus) cardAlpha = 0.24;
    else if (dimByBlink) cardAlpha = 0.5;
    else if (card.muted || ce?.status.state === "muted") cardAlpha = 0.42;
    ctx.globalAlpha = cardAlpha;

    let effectiveActiveCount = card.activeCount ?? card.count;
    for (const cid of snap.activeCases) {
      const kase = doc.cases.find((k) => k.id === cid);
      const ov = kase?.activeCounts[card.id];
      if (ov !== undefined) effectiveActiveCount = ov;
    }

    drawCard(ctx, card, ce, baseCe, {
      theme,
      isSelected,
      isHovered,
      isUpstream,
      isDownstream,
      isProposalAffected: state.proposalCardIds.has(card.id),
      effectiveActiveCount,
      plot: state.cardPlots.get(card.id),
      lens: state.lens,
      blinkActive: state.blinkActive,
      blinkChanged,
      globalPlanes: state.globalPlanes,
      imageCache: state.imageCache,
      hitRegions,
    });
    ctx.restore();
  }

  if (state.marquee) {
    const m = state.marquee;
    ctx.save();
    ctx.fillStyle = "rgba(56, 189, 248, 0.1)";
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1 / camera.zoom;
    ctx.fillRect(m.x, m.y, m.width, m.height);
    ctx.strokeRect(m.x, m.y, m.width, m.height);
    ctx.restore();
  }

  ctx.restore();

  // Screen-space zoom-invariant Probe HUD (clamped inside viewport)
  if (state.probe) {
    const sx = state.probe.worldX * camera.zoom + camera.x;
    const sy = state.probe.worldY * camera.zoom + camera.y;
    drawProbeHud(ctx, state.probe, sx, sy, width, height);
  }

  // Auto canvas-native Minimap when workspace scales to >= 8 cards
  if (Object.keys(doc.cards).length >= 8) {
    drawMinimap(ctx, doc, snap, state.selectedCardIds, camera, width, height, theme);
  }

  if (state.pieMenu) drawRadialPieMenu(ctx, state.pieMenu);
  if (state.scrubLabel) {
    ctx.save();
    ctx.font = FONT_MONO_BOLD;
    const tw = ctx.measureText(state.scrubLabel).width + 22;
    roundRect(ctx, width / 2 - tw / 2, 54, tw, 24, 12);
    ctx.fillStyle = "#14171f";
    ctx.fill();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(state.scrubLabel, width / 2 - tw / 2 + 11, 66);
    ctx.restore();
  }

  return hitRegions;
}

function computeCardPortAnchors(card: Card, ce: CardEval | undefined): PortAnchors {
  const out = new Map<string, Point2D>();
  const inn = new Map<string, Point2D>();
  if (!card.model) return { out, in: inn };
  const activeTabId = ce?.activeTab ?? card.model.activeTab;
  const tab = card.model.tabs.find((t) => t.id === activeTabId) ?? card.model.tabs[0];
  let curY = card.bounds.y + 40;
  if (card.model.tabs.length > 0) curY += 25;
  if (tab) {
    for (let i = 0; i < tab.lines.length; i++) {
      const line = tab.lines[i];
      const m = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
      if (m) {
        out.set(m[1], { x: card.bounds.x + card.bounds.width, y: curY + 9 });
      }
      const rhs = line.split(/[:=<>≤≥]+/).slice(1).join(" ");
      for (const tok of rhs.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\b/g)) {
        if (!inn.has(tok[1])) {
          inn.set(tok[1], { x: card.bounds.x, y: curY + 9 });
        }
      }
      if (m && !inn.has(m[1])) {
        inn.set(m[1], { x: card.bounds.x, y: curY + 9 });
      }
      curY += 25;
    }
  }
  return { out, in: inn };
}

function cardChangedFromBaseline(
  ce: CardEval | undefined,
  baseCe: CardEval | undefined,
): boolean {
  if (!ce || !baseCe) return ce !== baseCe;
  if (ce.gates.length !== baseCe.gates.length) return true;
  for (let i = 0; i < ce.gates.length; i++) {
    if (ce.gates[i].pass !== baseCe.gates[i].pass) return true;
  }
  for (const [k, v] of Object.entries(ce.symbols)) {
    if (baseCe.symbols[k]?.formatted !== v.formatted) return true;
  }
  return false;
}

function compactValueText(raw: string): string {
  const m = raw.match(/^(-?[\d.]+)\s*([^\s[]*)\s*\[(-?[\d.]+)[^\]]*\.\.(-?[\d.]+)[^\]]*\]$/);
  if (m) {
    const [, nom, unit, lo, hi] = m;
    const half = (Number(hi) - Number(lo)) / 2;
    if (Number.isFinite(half) && half > 0) {
      return `${nom} ${unit} ±${Number(half.toPrecision(2))}`.trim();
    }
  }
  return raw;
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: Card,
  ce: CardEval | undefined,
  baseCe: CardEval | undefined,
  opts: {
    theme: ThemePalette;
    isSelected: boolean;
    isHovered: boolean;
    isUpstream: boolean;
    isDownstream: boolean;
    isProposalAffected: boolean;
    effectiveActiveCount: number;
    plot?: CardPlotData;
    lens: ShadingLens;
    blinkActive: boolean;
    blinkChanged: boolean;
    globalPlanes: [boolean, boolean, boolean];
    imageCache: Map<string, HTMLImageElement>;
    hitRegions: HitRegion[];
  },
): void {
  const t = opts.theme;
  const x = card.bounds.x;
  const y = card.bounds.y;
  const w = card.bounds.width;
  const h = computeCardHeight(card, ce, Boolean(opts.plot));
  const hasFail = ce ? ce.gates.some((g) => !g.pass) : false;
  const hasPass = ce ? ce.gates.length > 0 && !hasFail : false;
  const subAccent = subsystemAccent(card.tags);

  // Elevated card body
  ctx.save();
  ctx.shadowColor = hasFail
    ? "rgba(220, 38, 38, 0.16)"
    : opts.isSelected
      ? t.cardSelectedShadow
      : t.cardShadow;
  ctx.shadowBlur = opts.isSelected ? 22 : hasFail ? 18 : 12;
  ctx.shadowOffsetY = opts.isSelected ? 4 : 3;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = opts.blinkChanged ? t.cardBgBlink : t.cardBg;
  ctx.fill();
  ctx.restore();

  // Clipped tinted header strip + 3px subsystem accent pip
  ctx.save();
  roundRect(ctx, x, y, w, h, 10);
  ctx.clip();
  ctx.fillStyle = t.cardHeaderBg;
  ctx.fillRect(x, y, w, 34);
  // Subsystem left accent pip in header
  ctx.fillStyle = hasFail ? t.failFg : subAccent;
  ctx.fillRect(x, y, 3.5, 34);
  // Margin lens: full-height left criticality strip
  if (opts.lens === "margin" && (hasFail || hasPass)) {
    ctx.fillStyle = hasFail ? t.failFg : t.passFg;
    ctx.fillRect(x, y, 4, h);
  }
  ctx.restore();

  // On-canvas Agent Proposal Diff halo
  if (opts.isProposalAffected) {
    ctx.save();
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, 13);
    ctx.strokeStyle = t.accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.restore();
  }

  let border = t.cardBorder;
  let lineWidth = 1;
  if (opts.isSelected) {
    border = t.cardSelectedBorder;
    lineWidth = 1.8;
  } else if (opts.blinkChanged) {
    border = "#f59e0b";
    lineWidth = 1.8;
  } else if (hasFail) {
    border = t.failFg;
    lineWidth = 1.6;
  } else if (opts.isUpstream) {
    border = "#f59e0b";
    lineWidth = 1.5;
  } else if (opts.isDownstream) {
    border = t.accent;
    lineWidth = 1.5;
  }
  roundRect(ctx, x, y, w, h, 10);
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  // Plane 0: Base Visual
  if (opts.globalPlanes[0] && card.planes[0]?.visible && card.visual?.type === "media") {
    const img = opts.imageCache.get(card.visual.asset);
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha *= card.planes[0].opacity;
      roundRect(ctx, x + 2, y + 34, w - 4, h - 36, 8);
      ctx.clip();
      ctx.drawImage(img, x + 2, y + 34, w - 4, h - 36);
      ctx.restore();
    }
  }

  // Header right badges first (pixel-budgeted)
  let rightCursor = x + w - 10;
  if (card.muted || ce?.status.state === "muted") {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "MUTED", t.badgeNeutralBg, t.badgeNeutralFg);
  } else if (hasFail) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "FAIL", t.failBg, t.failFg);
  } else if (hasPass) {
    rightCursor = drawRightBadge(ctx, rightCursor, y + 17, "PASS", t.passBg, t.passFg);
  }
  const isDegradedCount = opts.effectiveActiveCount < card.count;
  const countLabel = isDegradedCount
    ? `${opts.effectiveActiveCount}/${card.count}×`
    : `${card.count}×`;
  const countX = drawRightBadge(
    ctx,
    rightCursor - 4,
    y + 17,
    countLabel,
    isDegradedCount ? t.amberBg : t.badgeNeutralBg,
    isDegradedCount ? t.amberFg : t.badgeNeutralFg,
  );
  opts.hitRegions.push({
    kind: "count",
    cardId: card.id,
    rect: { x: countX, y: y + 8, width: rightCursor - 4 - countX, height: 18 },
  });

  // Pixel-clipped Card Title (double-click to rename)
  const maxTitleW = Math.max(40, countX - x - 20);
  ctx.font = FONT_SANS;
  ctx.fillStyle = t.ink;
  ctx.textBaseline = "middle";
  ctx.fillText(truncateToWidth(ctx, card.name, maxTitleW), x + 13, y + 17.5);
  opts.hitRegions.push({
    kind: "title",
    cardId: card.id,
    rect: { x: x + 8, y: y + 4, width: maxTitleW, height: 26 },
  });

  // Header hairline divider
  ctx.beginPath();
  ctx.moveTo(x, y + 34);
  ctx.lineTo(x + w, y + 34);
  ctx.strokeStyle = t.divider;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Plane 2: Live Model
  if (opts.globalPlanes[2] && card.planes[2]?.visible && card.model) {
    ctx.save();
    ctx.globalAlpha *= card.planes[2].opacity;
    const activeTabId = ce?.activeTab ?? card.model.activeTab;
    const tab = card.model.tabs.find((tabItem) => tabItem.id === activeTabId) ?? card.model.tabs[0];

    let curY = y + 34;

    // Integrated underline tab rail (clean Linear/Figma style, zero floating black boxes!)
    if (card.model.tabs.length > 0) {
      const railH = 24;
      let tx = x + 12;
      for (const tabItem of card.model.tabs) {
        const active = tabItem.id === activeTabId;
        ctx.font = active ? FONT_SMALL_BOLD : FONT_SMALL;
        const tw = ctx.measureText(tabItem.name).width;
        ctx.fillStyle = active ? t.ink : t.inkMuted;
        ctx.textBaseline = "middle";
        ctx.fillText(tabItem.name, tx, curY + railH / 2);
        if (active) {
          ctx.fillStyle = subAccent;
          ctx.fillRect(tx, curY + railH - 2, tw, 2);
        }
        opts.hitRegions.push({
          kind: "tab",
          cardId: card.id,
          tabId: tabItem.id,
          rect: { x: tx - 4, y: curY + 2, width: tw + 8, height: railH - 2 },
        });
        tx += tw + 14;
      }
      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL_BOLD;
        ctx.fillStyle = t.inkSubtle;
        ctx.textBaseline = "middle";
        ctx.fillText("+", tx, curY + railH / 2);
      }
      opts.hitRegions.push({
        kind: "addTab",
        cardId: card.id,
        rect: { x: tx - 4, y: curY + 2, width: 18, height: railH - 2 },
      });
      ctx.beginPath();
      ctx.moveTo(x, curY + railH);
      ctx.lineTo(x + w, curY + railH);
      ctx.strokeStyle = t.divider;
      ctx.lineWidth = 1;
      ctx.stroke();
      curY += railH + 6;
    } else {
      curY += 6;
    }

    if (tab) {
      const gateByLine = new Map(ce?.gates.map((g) => [g.lineIndex, g]) ?? []);
      const rowH = 25;
      for (let i = 0; i < tab.lines.length; i++) {
        const line = tab.lines[i];
        const gate = gateByLine.get(i);
        const err = ce?.errors[i];
        const symMatch = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
        const symName = symMatch?.[1];
        const symEval: SymbolEval | undefined = symName ? ce?.symbols[symName] : undefined;
        const baseSymEval = symName ? baseCe?.symbols[symName] : undefined;
        const symMeta = symName ? card.model.symbols[symName] : undefined;
        const isSacred = symMeta?.lock === "sacred";
        const isLiteral = LITERAL_SCRUB_RE.test(line);
        const isBoundOverride = symName ? ce?.boundSymbols.includes(symName) : false;

        // Subtle tinted row band on Gate rows so pass/fail reads immediately
        if (gate) {
          ctx.fillStyle = gate.pass ? t.passRowWash : t.failRowWash;
          roundRect(ctx, x + 6, curY - 2, w - 12, rowH - 2, 5);
          ctx.fill();
        }

        // Measure & paint right badge first so left text never collides
        let badgeLeftX = x + w - 12;
        if (gate) {
          const margin =
            gate.marginPct !== undefined && gate.marginPct !== null
              ? ` ${gate.marginPct >= 0 ? "+" : ""}${gate.marginPct.toFixed(0)}%`
              : "";
          const badgeText = `${gate.pass ? "✓" : "✕"}${margin}`;
          badgeLeftX = drawRightBadge(
            ctx,
            x + w - 10,
            curY + 9,
            badgeText,
            gate.pass ? t.passBg : t.failBg,
            gate.pass ? t.passFg : t.failFg,
          );
          // Inline horizontal margin gauge bar
          const gaugeW = 30;
          const gaugeH = 4;
          const gx = badgeLeftX - gaugeW - 6;
          const gy = curY + 7;
          roundRect(ctx, gx, gy, gaugeW, gaugeH, 2);
          ctx.fillStyle = t.gaugeTrack;
          ctx.fill();
          const mp = gate.marginPct ?? (gate.pass ? 25 : -25);
          const frac = Math.min(1, Math.max(0.16, Math.abs(mp) / 60));
          roundRect(ctx, gx, gy, gaugeW * frac, gaugeH, 2);
          ctx.fillStyle = !gate.pass ? t.failFg : mp < 15 ? "#f59e0b" : t.passFg;
          ctx.fill();
          badgeLeftX = gx - 4;

          opts.hitRegions.push({
            kind: "gate",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            rect: { x: gx, y: curY, width: x + w - 10 - gx, height: 19 },
          });
        } else if (symEval && symName) {
          const valChanged =
            opts.blinkActive && baseSymEval && baseSymEval.formatted !== symEval.formatted;
          const compact = compactValueText(symEval.formatted);
          const hasUncertainty = compact.includes("±");
          const badgeLabel =
            opts.lens === "provenance" && isSacred
              ? `🔒 ${compact}`
              : isBoundOverride
                ? `● ${compact}`
                : compact;

          if (valChanged || isBoundOverride || (opts.lens === "provenance" && isSacred)) {
            const badgeBg = valChanged
              ? t.amberBg
              : isBoundOverride
                ? t.overrideBg
                : t.amberBg;
            const badgeFg = valChanged
              ? t.amberFg
              : isBoundOverride
                ? t.overrideFg
                : t.amberFg;
            badgeLeftX = drawRightBadge(ctx, x + w - 11, curY + 9, badgeLabel, badgeBg, badgeFg);
          } else if (isLiteral && !isSacred) {
            // Tactile recessed scrub pill for editable literal inputs
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const pw = tw + 14;
            const px = x + w - 11 - pw;
            roundRect(ctx, px, curY + 0.5, pw, 18, 5);
            ctx.fillStyle = t.pillBg;
            ctx.fill();
            ctx.strokeStyle = opts.isHovered ? t.pillHoverBorder : t.pillBorder;
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = t.ink;
            ctx.textBaseline = "middle";
            ctx.fillText(badgeLabel, px + 7, curY + 9.5);
            badgeLeftX = px - 2;
          } else {
            // Clean borderless readout for derived outputs (secondary-toned `±` + micro whisker)
            ctx.font = FONT_MONO_BOLD;
            const tw = ctx.measureText(badgeLabel).width;
            const px = x + w - 12 - tw;
            ctx.textBaseline = "middle";
            if (hasUncertainty) {
              const [mainPart, uncPart] = badgeLabel.split("±");
              ctx.fillStyle = t.ink;
              ctx.fillText(mainPart, px, curY + 8);
              const mw = ctx.measureText(mainPart).width;
              ctx.fillStyle = t.inkMuted;
              ctx.fillText(`±${uncPart}`, px + mw, curY + 8);
              const uy = curY + 16.5;
              ctx.strokeStyle = t.gaugeTrack;
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(px + 2, uy);
              ctx.lineTo(px + tw - 2, uy);
              ctx.stroke();
              ctx.fillStyle = t.accent;
              ctx.fillRect(px + tw * 0.34, uy - 1, tw * 0.32, 2.2);
            } else {
              ctx.fillStyle = t.ink;
              ctx.fillText(badgeLabel, px, curY + 9.5);
            }
            badgeLeftX = px - 4;
          }

          if (!isSacred && isLiteral) {
            opts.hitRegions.push({
              kind: "scrub",
              cardId: card.id,
              tabId: tab.id,
              lineIndex: i,
              symbol: symName,
              rect: { x: badgeLeftX, y: curY, width: x + w - 11 - badgeLeftX, height: 19 },
            });
          }

          if (opts.isHovered || opts.isSelected) {
            ctx.beginPath();
            ctx.arc(x + w, curY + 9, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = t.cardBg;
            ctx.fill();
            ctx.strokeStyle = t.accent;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          opts.hitRegions.push({
            kind: "outHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x + w - 10, y: curY, width: 20, height: 19 },
          });
        }

        if (opts.isHovered && symName) {
          ctx.beginPath();
          ctx.arc(x, curY + 9, 4, 0, Math.PI * 2);
          ctx.fillStyle = t.cardBg;
          ctx.fill();
          ctx.strokeStyle = t.inkMuted;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          opts.hitRegions.push({
            kind: "inHandle",
            cardId: card.id,
            tabId: tab.id,
            lineIndex: i,
            symbol: symName,
            rect: { x: x - 10, y: curY, width: 20, height: 19 },
          });
        }

        // Syntax-highlighted left equation text clipped to pixel budget
        const maxTextW = Math.max(40, badgeLeftX - x - 18);
        drawEquationText(ctx, line, x + 12, curY + 9.5, maxTextW, {
          theme: t,
          isError: Boolean(err),
          isDerived: !isLiteral && !gate,
          isLiteral,
          isProvenance: opts.lens === "provenance",
        });

        opts.hitRegions.push({
          kind: "line",
          cardId: card.id,
          tabId: tab.id,
          lineIndex: i,
          rect: { x: x + 8, y: curY - 2, width: maxTextW + 4, height: rowH },
        });

        curY += rowH;
      }

      if (opts.isHovered || opts.isSelected) {
        ctx.font = FONT_SMALL;
        ctx.fillStyle = t.inkSubtle;
        ctx.textBaseline = "middle";
        ctx.fillText("+ add equation", x + 12, curY + 5);
      }
      opts.hitRegions.push({
        kind: "addLine",
        cardId: card.id,
        tabId: tab.id,
        rect: { x: x + 8, y: curY - 2, width: 96, height: 18 },
      });
    }

    // Embedded Live Interactive Sweep Plot (when toggled via P / Plot)
    if (opts.plot) {
      const plotRect: Rect = { x: x + 10, y: y + h - 90, width: w - 20, height: 80 };
      drawCardSweepPlot(ctx, plotRect, opts.plot, t);
      opts.hitRegions.push({
        kind: "plot",
        cardId: card.id,
        symbol: opts.plot.inputSymbol,
        rect: plotRect,
      });
    }

    // Dedicated sparkline footer (expanded in Time lens)
    const pts = ce?.telemetry.sparkline ?? [];
    if (!opts.plot && (pts.length >= 2 || opts.lens === "time")) {
      const sh = opts.lens === "time" ? 22 : 14;
      const sx = x + 12;
      const sy = y + h - sh - 6;
      const sw = w - 24;
      if (pts.length >= 2) {
        ctx.beginPath();
        pts.forEach((v, idx) => {
          const px = sx + (idx / (pts.length - 1)) * sw;
          const py = sy + sh - v * sh;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = t.accent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (opts.lens === "time") {
        ctx.fillStyle = t.inkSubtle;
        ctx.font = FONT_SMALL;
        ctx.fillText("steady-state (select Sequence case for time trace)", sx, sy + 10);
      }
    }
    ctx.restore();
  }

  // Plane 1: Attached normalized [u, v] Ink Markup
  if (opts.globalPlanes[1] && card.planes[1]?.visible && card.markup.length > 0) {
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

  // Bottom-right resize grip on selected/hovered card
  if (opts.isSelected || opts.isHovered) {
    ctx.strokeStyle = t.inkSubtle;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + w - 9, y + h - 3);
    ctx.lineTo(x + w - 3, y + h - 9);
    ctx.moveTo(x + w - 5, y + h - 3);
    ctx.lineTo(x + w - 3, y + h - 5);
    ctx.stroke();
    opts.hitRegions.push({
      kind: "resize",
      cardId: card.id,
      rect: { x: x + w - 14, y: y + h - 14, width: 16, height: 16 },
    });
  }
}

function drawEquationText(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  centerY: number,
  maxW: number,
  opts: {
    theme: ThemePalette;
    isError: boolean;
    isDerived: boolean;
    isLiteral: boolean;
    isProvenance: boolean;
  },
): void {
  const t = opts.theme;
  ctx.textBaseline = "middle";
  if (opts.isError) {
    ctx.font = FONT_MONO;
    ctx.fillStyle = t.failFg;
    ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY);
    return;
  }
  const m = line.match(/^(\s*[A-Za-z_][A-Za-z_0-9]*)(\s*(?::=|=)\s*)(.*)$/);
  if (!m) {
    ctx.font = FONT_MONO;
    ctx.fillStyle = t.inkSecondary;
    ctx.fillText(truncateToWidth(ctx, line, maxW), x, centerY);
    return;
  }
  const [, sym, eq, rhs] = m;
  ctx.font = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO_SEMIBOLD;
  const symClamped = truncateToWidth(ctx, sym.trim(), maxW);
  ctx.fillStyle = opts.isProvenance && opts.isDerived ? t.overrideFg : t.ink;
  ctx.fillText(symClamped, x, centerY);
  const symW = ctx.measureText(symClamped).width;
  const remW = maxW - symW;
  if (remW < 18) return;

  ctx.font = opts.isProvenance && opts.isDerived ? FONT_MONO_ITALIC : FONT_MONO;
  ctx.fillStyle = opts.isLiteral ? t.inkMuted : t.inkSecondary;
  const rest = truncateToWidth(ctx, `${eq}${rhs}`, remW);
  ctx.fillText(rest, x + symW, centerY);
}

function drawCardSweepPlot(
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

  // Header label inside plot
  ctx.font = FONT_SMALL;
  ctx.fillStyle = t.inkMuted;
  ctx.textBaseline = "top";
  ctx.fillText(`Sweep: ${plot.outputLabel} vs ${plot.inputSymbol}`, x + 8, y + 5);
  ctx.textAlign = "right";
  ctx.fillStyle = t.accent;
  ctx.fillText("drag to scrub", x + w - 8, y + 5);
  ctx.textAlign = "left";

  const px0 = x + 10;
  const py0 = y + 20;
  const pw = w - 20;
  const ph = h - 32;

  const validYs = plot.ys.filter((v) => Number.isFinite(v));
  if (validYs.length < 2) {
    ctx.restore();
    return;
  }
  let minY = Math.min(...validYs);
  let maxY = Math.max(...validYs);
  if (plot.limitY !== undefined) {
    minY = Math.min(minY, plot.limitY);
    maxY = Math.max(maxY, plot.limitY);
  }
  const padY = Math.max(1e-6, (maxY - minY) * 0.14);
  minY -= padY;
  maxY += padY;
  const spanX = Math.max(1e-9, plot.maxX - plot.minX);
  const spanY = Math.max(1e-9, maxY - minY);

  const mapX = (vx: number) => px0 + ((vx - plot.minX) / spanX) * pw;
  const mapY = (vy: number) => py0 + ph - ((vy - minY) / spanY) * ph;

  // Subtle horizontal mid-gridline
  ctx.strokeStyle = t.plotGrid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px0, py0 + ph * 0.5);
  ctx.lineTo(px0 + pw, py0 + ph * 0.5);
  ctx.stroke();

  // Shaded infeasible band if a gate limit is present
  if (plot.limitY !== undefined) {
    const ly = mapY(plot.limitY);
    ctx.fillStyle = t.failRowWash;
    if (plot.limitOp === "<=") {
      ctx.fillRect(px0, py0, pw, Math.max(0, ly - py0));
    } else {
      ctx.fillRect(px0, ly, pw, Math.max(0, py0 + ph - ly));
    }
    ctx.strokeStyle = t.failFg;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px0, ly);
    ctx.lineTo(px0 + pw, ly);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Curve + soft area fill
  ctx.beginPath();
  let started = false;
  let lastPx = px0;
  for (let i = 0; i < plot.xs.length; i++) {
    const vy = plot.ys[i];
    if (!Number.isFinite(vy)) continue;
    const cx = mapX(plot.xs[i]);
    const cy = mapY(vy);
    if (!started) {
      ctx.moveTo(cx, cy);
      started = true;
    } else {
      ctx.lineTo(cx, cy);
    }
    lastPx = cx;
  }
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  if (started) {
    ctx.lineTo(lastPx, py0 + ph);
    ctx.lineTo(px0, py0 + ph);
    ctx.closePath();
    ctx.fillStyle = "rgba(2, 132, 199, 0.1)";
    ctx.fill();
  }

  // Current operating point crosshair
  const curPx = Math.max(px0, Math.min(px0 + pw, mapX(plot.currentX)));
  ctx.strokeStyle = t.inkMuted;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.moveTo(curPx, py0);
  ctx.lineTo(curPx, py0 + ph);
  ctx.stroke();
  ctx.setLineDash([]);

  // Interpolate current Y for dot
  const idx = Math.min(
    plot.xs.length - 1,
    Math.max(0, Math.round(((plot.currentX - plot.minX) / spanX) * (plot.xs.length - 1))),
  );
  const curY = plot.ys[idx];
  if (Number.isFinite(curY)) {
    const curPy = mapY(curY);
    ctx.beginPath();
    ctx.arc(curPx, curPy, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = t.accent;
    ctx.fill();
    ctx.strokeStyle = t.cardBg;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Bottom min/max axis labels
  ctx.font = FONT_SMALL;
  ctx.fillStyle = t.inkSubtle;
  ctx.textBaseline = "bottom";
  const uSuffix = plot.inputUnit && plot.inputUnit !== "1" ? ` ${plot.inputUnit}` : "";
  ctx.fillText(`${Number(plot.minX.toPrecision(3))}${uSuffix}`, px0, y + h - 2);
  ctx.textAlign = "right";
  ctx.fillText(`${Number(plot.maxX.toPrecision(3))}${uSuffix}`, px0 + pw, y + h - 2);
  ctx.textAlign = "left";
  ctx.restore();
}

function drawProbeHud(
  ctx: CanvasRenderingContext2D,
  probe: ProbeHudState,
  screenX: number,
  screenY: number,
  viewW: number,
  viewH: number,
): void {
  const sensRows = probe.sensitivities?.length ?? 0;
  const pw = 236;
  const ph = 32 + probe.lines.length * 16 + sensRows * 16 + (probe.ensemble ? 26 : 0);
  const px = Math.max(12, Math.min(viewW - pw - 12, screenX + 16));
  const py = Math.max(54, Math.min(viewH - ph - 58, screenY - ph / 2));

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.24)";
  ctx.shadowBlur = 16;
  roundRect(ctx, px, py, pw, ph, 9);
  ctx.fillStyle = "rgba(20, 23, 31, 0.96)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.fillStyle = "#ffffff";
  ctx.font = FONT_SANS;
  ctx.textBaseline = "top";
  ctx.fillText(truncateToWidth(ctx, probe.title, pw - 20), px + 10, py + 8);

  let curY = py + 26;
  ctx.font = FONT_MONO;
  ctx.fillStyle = "#cbd5e1";
  for (const l of probe.lines) {
    ctx.fillText(truncateToWidth(ctx, l, pw - 20), px + 10, curY);
    curY += 16;
  }

  if (probe.sensitivities && probe.sensitivities.length > 0) {
    for (const s of probe.sensitivities) {
      ctx.fillStyle = "#94a3b8";
      ctx.fillText(`∂ ${s.label}`, px + 10, curY);
      const barW = Math.min(70, Math.abs(s.elasticity) * 40);
      ctx.fillStyle = s.elasticity >= 0 ? "#f59e0b" : "#38bdf8";
      ctx.fillRect(px + pw - 10 - barW, curY + 3, barW, 8);
      curY += 16;
    }
  }

  if (probe.ensemble) {
    const { min, nominal, max } = probe.ensemble;
    const span = Math.max(1e-9, max - min);
    const nomT = (nominal - min) / span;
    ctx.fillStyle = "#334155";
    roundRect(ctx, px + 10, curY + 6, pw - 20, 6, 3);
    ctx.fill();
    ctx.fillStyle = "#38bdf8";
    roundRect(ctx, px + 10, curY + 6, (pw - 20) * nomT, 6, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px + 10 + (pw - 20) * nomT, curY + 9, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  ctx.restore();
}

function drawMinimap(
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
  const mw = 168;
  const mh = 104;
  const mx = viewW - mw - 14;
  const my = viewH - mh - 56;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of cards) {
    minX = Math.min(minX, c.bounds.x);
    minY = Math.min(minY, c.bounds.y);
    maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
    maxY = Math.max(maxY, c.bounds.y + c.bounds.height);
  }
  const pad = 120;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const scale = Math.min((mw - 12) / Math.max(1, maxX - minX), (mh - 12) / Math.max(1, maxY - minY));
  const ox = mx + 6 - minX * scale;
  const oy = my + 6 - minY * scale;

  ctx.save();
  roundRect(ctx, mx, my, mw, mh, 9);
  ctx.fillStyle = t.cardBg;
  ctx.globalAlpha = 0.88;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = t.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  for (const c of cards) {
    const ce = snap.cards[c.id];
    const fail = ce?.gates.some((g) => !g.pass);
    ctx.fillStyle = selectedIds.has(c.id)
      ? t.accent
      : fail
        ? t.failFg
        : ce && ce.gates.length > 0
          ? t.passFg
          : t.inkMuted;
    ctx.fillRect(
      ox + c.bounds.x * scale,
      oy + c.bounds.y * scale,
      Math.max(4, c.bounds.width * scale),
      Math.max(3, c.bounds.height * scale),
    );
  }

  // Camera viewport frustum
  const vx = -camera.x / camera.zoom;
  const vy = -camera.y / camera.zoom;
  const vw = viewW / camera.zoom;
  const vh = viewH / camera.zoom;
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 1.1;
  ctx.strokeRect(ox + vx * scale, oy + vy * scale, vw * scale, vh * scale);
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

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxW) end--;
  return `${text.slice(0, end)}…`;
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
  const pw = tw + 11;
  const ph = 17;
  const px = rightX - pw;
  const py = centerY - ph / 2;
  roundRect(ctx, px, py, pw, ph, 5);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, px + 5.5, centerY + 0.5);
  return px;
}

function drawDraftingGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
  t: ThemePalette,
): void {
  const minor = 24 * camera.zoom;
  if (minor < 7) return;
  const major = minor * 5;

  // Faint major architectural grid lines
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

  // Precision minor dots
  const ox = ((camera.x % minor) + minor) % minor;
  const oy = ((camera.y % minor) + minor) % minor;
  ctx.fillStyle = t.dotMinor;
  for (let gx = ox; gx < width; gx += minor) {
    for (let gy = oy; gy < height; gy += minor) {
      ctx.fillRect(gx - 0.6, gy - 0.6, 1.3, 1.3);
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
