export type ShadingLens = "schematic" | "margin" | "provenance" | "time";

export type ThemeId =
  | "studio-slate" | "cobalt-cream" | "racing-green" | "espresso-chartreuse"
  | "drafting-mat" | "aubergine-tungsten" | "milled-titanium";

export type ThemeMode = ThemeId;
export type ThemePolarity = "light" | "dark";

export const DEFAULT_THEME_ID: ThemeId = "studio-slate";
const THEME_STORAGE_KEY = "manifold.theme";

export interface ThemePalette {
  bg: string; dotMinor: string; gridMajor: string;
  cardBg: string; cardBgBlink: string; cardHeaderBg: string; cardBorder: string; cardSelectedBorder: string;
  cardShadow: string; cardSelectedShadow: string; divider: string;
  ink: string; inkSecondary: string; inkMuted: string; inkSubtle: string;
  pillBg: string; pillBorder: string; pillHoverBorder: string;
  badgeNeutralBg: string; badgeNeutralFg: string;
  passBg: string; passFg: string; passRowWash: string;
  failBg: string; failFg: string; failRowWash: string;
  amberBg: string; amberFg: string; overrideBg: string; overrideFg: string;
  accent: string; linkDefault: string; linkPillBg: string;
  plotBg: string; plotGrid: string; gaugeTrack: string;
}

export interface ThemeHudTokens {
  surface: string; surfaceSolid: string; surfaceElev: string;
  border: string; borderSubtle: string; accentFg: string; shadowSm: string; shadowLg: string;
}

export interface ThemeDefinition {
  id: ThemeId; name: string; polarity: ThemePolarity;
  swatches: [string, string, string]; palette: ThemePalette; hud: ThemeHudTokens;
}

interface ThemeSeed {
  id: ThemeId; name: string; polarity: ThemePolarity;
  bg: string; cardBg: string; cardHeaderBg: string; cardBgBlink?: string; pillBg: string;
  ink: string; inkSecondary: string; inkMuted: string; inkSubtle: string;
  accent: string; accentFg?: string; linkDefault: string;
  passBg?: string; passFg?: string; failBg?: string; failFg?: string;
  amberBg?: string; amberFg?: string; overrideBg?: string; overrideFg?: string;
  hudSurface: string; hudSolid: string; hudElev: string; border?: string;
}

function makeTheme(s: ThemeSeed): ThemeDefinition {
  const d = s.polarity === "dark";
  const border = s.border ?? (d ? "rgba(255, 255, 255, 0.12)" : "rgba(20, 21, 26, 0.15)");
  const divider = d ? "rgba(255, 255, 255, 0.08)" : "rgba(20, 21, 26, 0.085)";
  return {
    id: s.id, name: s.name, polarity: s.polarity, swatches: [s.bg, s.cardBg, s.accent],
    palette: {
      bg: s.bg,
      dotMinor: d ? "rgba(255, 255, 255, 0.11)" : "rgba(20, 21, 26, 0.15)",
      gridMajor: d ? "rgba(255, 255, 255, 0.036)" : "rgba(20, 21, 26, 0.05)",
      cardBg: s.cardBg, cardBgBlink: s.cardBgBlink ?? (d ? "#383224" : "#fffbeb"), cardHeaderBg: s.cardHeaderBg,
      cardBorder: border, cardSelectedBorder: s.accent,
      cardShadow: d ? "rgba(0, 0, 0, 0.32)" : "rgba(20, 21, 26, 0.08)",
      cardSelectedShadow: d ? "rgba(0, 0, 0, 0.38)" : "rgba(20, 21, 26, 0.14)",
      divider,
      ink: s.ink, inkSecondary: s.inkSecondary, inkMuted: s.inkMuted, inkSubtle: s.inkSubtle,
      pillBg: s.pillBg,
      pillBorder: d ? "rgba(255, 255, 255, 0.16)" : "rgba(20, 21, 26, 0.17)",
      pillHoverBorder: s.accent,
      badgeNeutralBg: d ? "rgba(255, 255, 255, 0.09)" : s.hudElev, badgeNeutralFg: s.inkSecondary,
      passBg: s.passBg ?? (d ? "rgba(34, 197, 94, 0.18)" : "#dcfce7"),
      passFg: s.passFg ?? (d ? "#6ee7b7" : "#116338"),
      passRowWash: d ? "rgba(34, 197, 94, 0.08)" : "rgba(17, 99, 56, 0.055)",
      failBg: s.failBg ?? (d ? "rgba(239, 68, 68, 0.22)" : "#fee2e2"),
      failFg: s.failFg ?? (d ? "#fca5a5" : "#b42318"),
      failRowWash: d ? "rgba(239, 68, 68, 0.10)" : "rgba(180, 35, 24, 0.065)",
      amberBg: s.amberBg ?? (d ? "rgba(245, 158, 11, 0.2)" : "#fef3c7"),
      amberFg: s.amberFg ?? (d ? "#fcd34d" : "#9a4a06"),
      overrideBg: s.overrideBg ?? (d ? "rgba(92, 168, 255, 0.18)" : "#e5e8ff"),
      overrideFg: s.overrideFg ?? (d ? "#7cc0ff" : "#1725cc"),
      accent: s.accent, linkDefault: s.linkDefault, linkPillBg: d ? s.cardHeaderBg : s.cardBg,
      plotBg: s.pillBg,
      plotGrid: d ? "rgba(255, 255, 255, 0.07)" : "rgba(20, 21, 26, 0.07)",
      gaugeTrack: d ? "rgba(255, 255, 255, 0.11)" : s.hudElev,
    },
    hud: {
      surface: s.hudSurface, surfaceSolid: s.hudSolid, surfaceElev: s.hudElev,
      border, borderSubtle: divider, accentFg: s.accentFg ?? (d ? "#0d1520" : "#ffffff"),
      shadowSm: d
        ? "0 4px 16px rgba(0, 0, 0, 0.34), 0 1px 2px rgba(0, 0, 0, 0.40)"
        : "0 2px 10px rgba(20, 21, 26, 0.07), 0 1px 2px rgba(20, 21, 26, 0.04)",
      shadowLg: d ? "0 20px 50px rgba(0, 0, 0, 0.54)" : "0 16px 40px rgba(20, 21, 26, 0.15)",
    },
  };
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "studio-slate": makeTheme({ id: "studio-slate", name: "Studio Slate", polarity: "dark", bg: "#23262b", cardBg: "#2c3037", cardHeaderBg: "#323740", pillBg: "#252930", ink: "#f3f5f8", inkSecondary: "#d0d5dd", inkMuted: "#a4acb8", inkSubtle: "#96a0ae", accent: "#5ca8ff", linkDefault: "#808b9a", hudSurface: "rgba(40, 44, 52, 0.92)", hudSolid: "#2b2f37", hudElev: "#383e48" }),
  "cobalt-cream": makeTheme({ id: "cobalt-cream", name: "Cobalt & Cream", polarity: "light", bg: "#faf6ec", cardBg: "#ffffff", cardHeaderBg: "#f5efe1", pillBg: "#f7f3e8", ink: "#14151a", inkSecondary: "#373840", inkMuted: "#52535c", inkSubtle: "#62636d", accent: "#1e32ff", linkDefault: "#6c6a64", hudSurface: "rgba(255, 254, 250, 0.93)", hudSolid: "#ffffff", hudElev: "#f0eadc" }),
  "racing-green": makeTheme({ id: "racing-green", name: "Racing Green & Brass", polarity: "dark", bg: "#0f241d", cardBg: "#17332a", cardHeaderBg: "#1c3d32", cardBgBlink: "#2a2d1d", pillBg: "#112820", ink: "#f4f0e4", inkSecondary: "#d4dfd8", inkMuted: "#a4bfb3", inkSubtle: "#92b0a3", accent: "#e5b95c", accentFg: "#11221c", linkDefault: "#6c9183", passBg: "rgba(74, 222, 128, 0.18)", failBg: "rgba(242, 107, 91, 0.22)", failFg: "#fca59b", amberBg: "rgba(229, 185, 92, 0.22)", amberFg: "#f5d07a", overrideBg: "rgba(229, 185, 92, 0.2)", overrideFg: "#f2ce7e", hudSurface: "rgba(20, 44, 36, 0.93)", hudSolid: "#163027", hudElev: "#214539", border: "rgba(229, 185, 92, 0.2)" }),
  "espresso-chartreuse": makeTheme({ id: "espresso-chartreuse", name: "Espresso & Chartreuse", polarity: "dark", bg: "#211d1a", cardBg: "#2c2723", cardHeaderBg: "#342e29", cardBgBlink: "#383022", pillBg: "#231f1c", ink: "#f7f3ea", inkSecondary: "#dcd4c8", inkMuted: "#b6aba0", inkSubtle: "#a3988c", accent: "#c8ff2e", accentFg: "#1b1815", linkDefault: "#8f8377", passBg: "rgba(74, 222, 128, 0.18)", failBg: "rgba(255, 107, 74, 0.22)", failFg: "#ffa28c", amberBg: "rgba(245, 158, 11, 0.22)", overrideBg: "rgba(200, 255, 46, 0.16)", overrideFg: "#d8ff6b", hudSurface: "rgba(40, 35, 31, 0.93)", hudSolid: "#2b2622", hudElev: "#3a332d" }),
  "drafting-mat": makeTheme({ id: "drafting-mat", name: "Drafting Mat & Vellum", polarity: "light", bg: "#e6e0d5", cardBg: "#fbf9f5", cardHeaderBg: "#f2ede4", pillBg: "#f3eee5", ink: "#261f23", inkSecondary: "#453d41", inkMuted: "#5e5659", inkSubtle: "#6a6265", accent: "#4338ca", linkDefault: "#6e6560", failBg: "#ffedd5", failFg: "#b43c0a", overrideBg: "#e8e6ff", overrideFg: "#3730a3", hudSurface: "rgba(251, 249, 245, 0.94)", hudSolid: "#fbf9f5", hudElev: "#ece6db" }),
  "aubergine-tungsten": makeTheme({ id: "aubergine-tungsten", name: "Aubergine & Tungsten", polarity: "dark", bg: "#1c1522", cardBg: "#281f30", cardHeaderBg: "#31263b", cardBgBlink: "#382a24", pillBg: "#201828", ink: "#f5eef8", inkSecondary: "#d8cae2", inkMuted: "#b6a5c4", inkSubtle: "#a291b2", accent: "#f5a623", accentFg: "#1c1408", linkDefault: "#89769c", passBg: "rgba(52, 211, 153, 0.18)", failBg: "rgba(251, 113, 133, 0.22)", failFg: "#fda4af", amberBg: "rgba(245, 166, 35, 0.22)", amberFg: "#ffc35c", overrideBg: "rgba(245, 166, 35, 0.2)", overrideFg: "#ffbe4f", hudSurface: "rgba(37, 28, 45, 0.93)", hudSolid: "#271e30", hudElev: "#362a42" }),
  "milled-titanium": makeTheme({ id: "milled-titanium", name: "Milled Titanium & Crimson", polarity: "light", bg: "#dce0e5", cardBg: "#ffffff", cardHeaderBg: "#f4f6f8", pillBg: "#f2f4f7", ink: "#111214", inkSecondary: "#373c44", inkMuted: "#505660", inkSubtle: "#5f6672", accent: "#d71921", linkDefault: "#646b75", passFg: "#0e6b43", failFg: "#b31219", overrideBg: "#fde8e9", overrideFg: "#b31219", hudSurface: "rgba(255, 255, 255, 0.94)", hudSolid: "#ffffff", hudElev: "#e9edf2", border: "rgba(17, 18, 20, 0.17)" }),
};

export const THEME_LIST: ThemeDefinition[] = Object.values(THEMES);
export const getTheme = (id: ThemeId): ThemeDefinition => THEMES[id] ?? THEMES[DEFAULT_THEME_ID];
export function loadSavedThemeId(): ThemeId {
  try { const saved = localStorage.getItem(THEME_STORAGE_KEY); if (saved && saved in THEMES) return saved as ThemeId; } catch { /* ignore */ }
  return DEFAULT_THEME_ID;
}
export const cycleTheme = (current: ThemeId): ThemeId => THEME_LIST[(THEME_LIST.findIndex((t) => t.id === current) + 1) % THEME_LIST.length].id;

export function applyTheme(id: ThemeId): ThemeDefinition {
  const def = getTheme(id), root = document.documentElement, { palette: p, hud: h } = def;
  root.dataset.theme = def.polarity; root.dataset.themeId = def.id;
  const vars: Record<string, string> = {
    "--bg": p.bg, "--surface": h.surface, "--surface-solid": h.surfaceSolid, "--surface-elev": h.surfaceElev,
    "--border": h.border, "--border-subtle": h.borderSubtle, "--ink": p.ink, "--muted": p.inkMuted,
    "--accent": p.accent, "--accent-fg": h.accentFg, "--pass": p.passFg, "--pass-bg": p.passBg,
    "--fail": p.failFg, "--fail-bg": p.failBg, "--amber": p.amberFg, "--shadow-sm": h.shadowSm, "--shadow-lg": h.shadowLg,
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  try { localStorage.setItem(THEME_STORAGE_KEY, def.id); } catch { /* ignore */ }
  return def;
}

export const SANS_FAMILY = '"Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const MONO_FAMILY = '"JetBrains Mono Variable", "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_SANS = `600 12.5px ${SANS_FAMILY}`, FONT_SMALL = `500 10.5px ${SANS_FAMILY}`, FONT_SMALL_BOLD = `600 10.5px ${SANS_FAMILY}`;
export const FONT_MONO = `400 10.5px ${MONO_FAMILY}`, FONT_MONO_SEMIBOLD = `600 11px ${MONO_FAMILY}`, FONT_MONO_ITALIC = `italic 400 10.5px ${MONO_FAMILY}`;
export const FONT_MONO_BOLD = `600 9.5px ${MONO_FAMILY}`, FONT_VALUE_NUM = `600 11.5px ${MONO_FAMILY}`, FONT_VALUE_LIT = `500 11px ${MONO_FAMILY}`;
export const FONT_VALUE_UNIT = `400 10px ${MONO_FAMILY}`, FONT_VALUE_UNC = `400 9.5px ${MONO_FAMILY}`, FONT_KEYCAP = `600 9px ${MONO_FAMILY}`, FONT_LINK_PILL = `500 9.5px ${MONO_FAMILY}`;

const TAG_PALETTE = ["#5ca8ff", "#14b8a6", "#f59e0b", "#a78bfa", "#ec4899", "#22c55e", "#fb923c", "#38bdf8"];
export const subsystemCode = (tags: string[]): string | null => tags[0]?.trim().replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase() || null;
export function subsystemAccent(tags: string[]): string {
  const first = tags[0]?.trim(); if (!first) return "#64748b";
  let h = 0; for (let i = 0; i < first.length; i++) h = (h * 31 + first.charCodeAt(i)) >>> 0;
  return TAG_PALETTE[h % TAG_PALETTE.length];
}
export function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let end = text.length; while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxW) end--;
  return `${text.slice(0, end)}…`;
}
export function drawPill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lineWidth = 1): void {
  roundRect(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}
export function drawTextPill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, bg: string, fg: string, text: string, textX: number, textY: number, stroke?: string, lineWidth = 1): void {
  drawPill(ctx, x, y, w, h, r, bg, stroke, lineWidth); ctx.fillStyle = fg; ctx.textBaseline = "middle"; ctx.fillText(text, textX, textY);
}
export function drawRightBadge(ctx: CanvasRenderingContext2D, rightX: number, centerY: number, text: string, bg: string, fg: string, border?: string): number {
  ctx.font = FONT_MONO_BOLD; ctx.letterSpacing = "0.4px";
  const pw = ctx.measureText(text).width + 10, px = rightX - pw;
  drawTextPill(ctx, px, centerY - 8, pw, 16, 4.5, bg, fg, text, px + 5, centerY, border);
  ctx.letterSpacing = "0px"; return px;
}
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
export function gradeDash(grade: "wall" | "target" | "guess"): number[] {
  return grade === "wall" ? [] : grade === "target" ? [8, 2, 2, 2] : [1, 2.5];
}
export function drawGateGradeTick(ctx: CanvasRenderingContext2D, x: number, y: number, grade: "wall" | "target" | "guess", t: ThemePalette): void {
  const rx = Math.round(x);
  ctx.save();
  if (grade === "wall") {
    ctx.fillStyle = t.ink; ctx.fillRect(rx - 0.5, y - 2.5, 2, 9.5);
    ctx.strokeStyle = t.inkMuted; ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 0; k < 3; k++) { const hy = y - 1.5 + k * 3; ctx.moveTo(rx - 0.5, hy); ctx.lineTo(rx - 3.5, hy + 2.5); }
    ctx.stroke();
  } else if (grade === "target") {
    ctx.strokeStyle = t.inkMuted; ctx.lineWidth = 1.2; ctx.setLineDash([3, 1.5, 1, 1.5]);
    ctx.beginPath(); ctx.moveTo(rx + 0.5, y - 2.5); ctx.lineTo(rx + 0.5, y + 7); ctx.stroke();
  } else {
    ctx.strokeStyle = t.inkMuted; ctx.globalAlpha = 0.6; ctx.lineWidth = 1; ctx.setLineDash([1, 2]);
    ctx.beginPath(); ctx.moveTo(rx + 0.5, y - 2); ctx.lineTo(rx + 0.5, y + 6.5); ctx.stroke();
  }
  ctx.restore();
}
