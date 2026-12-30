export type ShadingLens = "schematic" | "margin" | "provenance" | "time";

export type ThemeId =
  | "studio-slate"
  | "cobalt-cream"
  | "racing-green"
  | "espresso-chartreuse"
  | "drafting-mat"
  | "aubergine-tungsten"
  | "milled-titanium";

export type ThemeMode = ThemeId;
export type ThemePolarity = "light" | "dark";

export const DEFAULT_THEME_ID: ThemeId = "studio-slate";
const THEME_STORAGE_KEY = "manifold.theme";

export interface ThemePalette {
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

export interface ThemeHudTokens {
  surface: string;
  surfaceSolid: string;
  surfaceElev: string;
  border: string;
  borderSubtle: string;
  accentFg: string;
  shadowSm: string;
  shadowLg: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  polarity: ThemePolarity;
  swatches: [string, string, string];
  palette: ThemePalette;
  hud: ThemeHudTokens;
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "studio-slate": {
    id: "studio-slate",
    name: "Studio Slate",
    polarity: "dark",
    swatches: ["#23262b", "#2c3037", "#5ca8ff"],
    palette: {
      bg: "#23262b",
      dotMinor: "rgba(255, 255, 255, 0.11)",
      gridMajor: "rgba(255, 255, 255, 0.036)",
      cardBg: "#2c3037",
      cardBgBlink: "#383224",
      cardHeaderBg: "#323740",
      cardBorder: "rgba(255, 255, 255, 0.11)",
      cardSelectedBorder: "#5ca8ff",
      cardShadow: "rgba(0, 0, 0, 0.28)",
      cardSelectedShadow: "rgba(92, 168, 255, 0.24)",
      divider: "rgba(255, 255, 255, 0.08)",
      ink: "#f3f5f8",
      inkSecondary: "#d0d5dd",
      inkMuted: "#a4acb8",
      inkSubtle: "#96a0ae",
      pillBg: "#252930",
      pillBorder: "rgba(255, 255, 255, 0.16)",
      pillHoverBorder: "#5ca8ff",
      badgeNeutralBg: "rgba(255, 255, 255, 0.09)",
      badgeNeutralFg: "#d6dbe3",
      passBg: "rgba(34, 197, 94, 0.18)",
      passFg: "#6ee7b7",
      passRowWash: "rgba(34, 197, 94, 0.08)",
      failBg: "rgba(239, 68, 68, 0.22)",
      failFg: "#fca5a5",
      failRowWash: "rgba(239, 68, 68, 0.1)",
      amberBg: "rgba(245, 158, 11, 0.2)",
      amberFg: "#fcd34d",
      overrideBg: "rgba(92, 168, 255, 0.18)",
      overrideFg: "#7cc0ff",
      accent: "#5ca8ff",
      linkDefault: "#808b9a",
      linkPillBg: "#323740",
      plotBg: "#252930",
      plotGrid: "rgba(255, 255, 255, 0.07)",
      gaugeTrack: "rgba(255, 255, 255, 0.11)",
    },
    hud: {
      surface: "rgba(40, 44, 52, 0.92)",
      surfaceSolid: "#2b2f37",
      surfaceElev: "#383e48",
      border: "rgba(255, 255, 255, 0.12)",
      borderSubtle: "rgba(255, 255, 255, 0.075)",
      accentFg: "#0d1520",
      shadowSm: "0 4px 16px rgba(0, 0, 0, 0.30), 0 1px 2px rgba(0, 0, 0, 0.36)",
      shadowLg: "0 20px 48px rgba(0, 0, 0, 0.50)",
    },
  },

  "cobalt-cream": {
    id: "cobalt-cream",
    name: "Cobalt & Cream",
    polarity: "light",
    swatches: ["#faf6ec", "#ffffff", "#1e32ff"],
    palette: {
      bg: "#faf6ec",
      dotMinor: "rgba(20, 21, 26, 0.14)",
      gridMajor: "rgba(20, 21, 26, 0.045)",
      cardBg: "#ffffff",
      cardBgBlink: "#fffbeb",
      cardHeaderBg: "#f5efe1",
      cardBorder: "rgba(20, 21, 26, 0.14)",
      cardSelectedBorder: "#1e32ff",
      cardShadow: "rgba(20, 21, 26, 0.06)",
      cardSelectedShadow: "rgba(30, 50, 255, 0.18)",
      divider: "rgba(20, 21, 26, 0.08)",
      ink: "#14151a",
      inkSecondary: "#373840",
      inkMuted: "#52535c",
      inkSubtle: "#62636d",
      pillBg: "#f7f3e8",
      pillBorder: "rgba(20, 21, 26, 0.16)",
      pillHoverBorder: "#1e32ff",
      badgeNeutralBg: "#f1ebdd",
      badgeNeutralFg: "#373840",
      passBg: "#dcfce7",
      passFg: "#116338",
      passRowWash: "rgba(17, 99, 56, 0.055)",
      failBg: "#fee2e2",
      failFg: "#b42318",
      failRowWash: "rgba(180, 35, 24, 0.065)",
      amberBg: "#fef3c7",
      amberFg: "#9a4a06",
      overrideBg: "#e5e8ff",
      overrideFg: "#1725cc",
      accent: "#1e32ff",
      linkDefault: "#6c6a64",
      linkPillBg: "#ffffff",
      plotBg: "#faf6ec",
      plotGrid: "rgba(20, 21, 26, 0.07)",
      gaugeTrack: "#e8e1d1",
    },
    hud: {
      surface: "rgba(255, 254, 250, 0.93)",
      surfaceSolid: "#ffffff",
      surfaceElev: "#f0eadc",
      border: "rgba(20, 21, 26, 0.14)",
      borderSubtle: "rgba(20, 21, 26, 0.08)",
      accentFg: "#ffffff",
      shadowSm: "0 2px 10px rgba(20, 21, 26, 0.06), 0 1px 2px rgba(20, 21, 26, 0.04)",
      shadowLg: "0 16px 40px rgba(20, 21, 26, 0.14)",
    },
  },

  "racing-green": {
    id: "racing-green",
    name: "Racing Green & Brass",
    polarity: "dark",
    swatches: ["#0f241d", "#17332a", "#e5b95c"],
    palette: {
      bg: "#0f241d",
      dotMinor: "rgba(244, 240, 228, 0.13)",
      gridMajor: "rgba(244, 240, 228, 0.04)",
      cardBg: "#17332a",
      cardBgBlink: "#2a2d1d",
      cardHeaderBg: "#1c3d32",
      cardBorder: "rgba(229, 185, 92, 0.2)",
      cardSelectedBorder: "#e5b95c",
      cardShadow: "rgba(0, 0, 0, 0.34)",
      cardSelectedShadow: "rgba(229, 185, 92, 0.24)",
      divider: "rgba(244, 240, 228, 0.09)",
      ink: "#f4f0e4",
      inkSecondary: "#d4dfd8",
      inkMuted: "#a4bfb3",
      inkSubtle: "#92b0a3",
      pillBg: "#112820",
      pillBorder: "rgba(244, 240, 228, 0.18)",
      pillHoverBorder: "#e5b95c",
      badgeNeutralBg: "rgba(244, 240, 228, 0.1)",
      badgeNeutralFg: "#d9e3dc",
      passBg: "rgba(74, 222, 128, 0.18)",
      passFg: "#6ee7b7",
      passRowWash: "rgba(74, 222, 128, 0.08)",
      failBg: "rgba(242, 107, 91, 0.22)",
      failFg: "#fca59b",
      failRowWash: "rgba(242, 107, 91, 0.1)",
      amberBg: "rgba(229, 185, 92, 0.22)",
      amberFg: "#f5d07a",
      overrideBg: "rgba(229, 185, 92, 0.2)",
      overrideFg: "#f2ce7e",
      accent: "#e5b95c",
      linkDefault: "#6c9183",
      linkPillBg: "#1c3d32",
      plotBg: "#10261f",
      plotGrid: "rgba(244, 240, 228, 0.07)",
      gaugeTrack: "rgba(244, 240, 228, 0.12)",
    },
    hud: {
      surface: "rgba(20, 44, 36, 0.93)",
      surfaceSolid: "#163027",
      surfaceElev: "#214539",
      border: "rgba(229, 185, 92, 0.2)",
      borderSubtle: "rgba(244, 240, 228, 0.09)",
      accentFg: "#11221c",
      shadowSm: "0 4px 16px rgba(0, 0, 0, 0.38), 0 1px 2px rgba(0, 0, 0, 0.44)",
      shadowLg: "0 20px 50px rgba(0, 0, 0, 0.56)",
    },
  },

  "espresso-chartreuse": {
    id: "espresso-chartreuse",
    name: "Espresso & Chartreuse",
    polarity: "dark",
    swatches: ["#211d1a", "#2c2723", "#c8ff2e"],
    palette: {
      bg: "#211d1a",
      dotMinor: "rgba(247, 243, 234, 0.12)",
      gridMajor: "rgba(247, 243, 234, 0.036)",
      cardBg: "#2c2723",
      cardBgBlink: "#383022",
      cardHeaderBg: "#342e29",
      cardBorder: "rgba(247, 243, 234, 0.12)",
      cardSelectedBorder: "#c8ff2e",
      cardShadow: "rgba(0, 0, 0, 0.34)",
      cardSelectedShadow: "rgba(200, 255, 46, 0.22)",
      divider: "rgba(247, 243, 234, 0.08)",
      ink: "#f7f3ea",
      inkSecondary: "#dcd4c8",
      inkMuted: "#b6aba0",
      inkSubtle: "#a3988c",
      pillBg: "#231f1c",
      pillBorder: "rgba(247, 243, 234, 0.16)",
      pillHoverBorder: "#c8ff2e",
      badgeNeutralBg: "rgba(247, 243, 234, 0.09)",
      badgeNeutralFg: "#dfd7cb",
      passBg: "rgba(74, 222, 128, 0.18)",
      passFg: "#6ee7b7",
      passRowWash: "rgba(74, 222, 128, 0.08)",
      failBg: "rgba(255, 107, 74, 0.22)",
      failFg: "#ffa28c",
      failRowWash: "rgba(255, 107, 74, 0.1)",
      amberBg: "rgba(245, 158, 11, 0.22)",
      amberFg: "#fcd34d",
      overrideBg: "rgba(200, 255, 46, 0.16)",
      overrideFg: "#d8ff6b",
      accent: "#c8ff2e",
      linkDefault: "#8f8377",
      linkPillBg: "#342e29",
      plotBg: "#231f1c",
      plotGrid: "rgba(247, 243, 234, 0.07)",
      gaugeTrack: "rgba(247, 243, 234, 0.11)",
    },
    hud: {
      surface: "rgba(40, 35, 31, 0.93)",
      surfaceSolid: "#2b2622",
      surfaceElev: "#3a332d",
      border: "rgba(247, 243, 234, 0.13)",
      borderSubtle: "rgba(247, 243, 234, 0.08)",
      accentFg: "#1b1815",
      shadowSm: "0 4px 16px rgba(0, 0, 0, 0.36), 0 1px 2px rgba(0, 0, 0, 0.42)",
      shadowLg: "0 20px 50px rgba(0, 0, 0, 0.56)",
    },
  },

  "drafting-mat": {
    id: "drafting-mat",
    name: "Drafting Mat & Vellum",
    polarity: "light",
    swatches: ["#e6e0d5", "#fbf9f5", "#4338ca"],
    palette: {
      bg: "#e6e0d5",
      dotMinor: "rgba(38, 31, 35, 0.16)",
      gridMajor: "rgba(38, 31, 35, 0.055)",
      cardBg: "#fbf9f5",
      cardBgBlink: "#fffbeb",
      cardHeaderBg: "#f2ede4",
      cardBorder: "rgba(38, 31, 35, 0.15)",
      cardSelectedBorder: "#4338ca",
      cardShadow: "rgba(38, 31, 35, 0.09)",
      cardSelectedShadow: "rgba(67, 56, 202, 0.18)",
      divider: "rgba(38, 31, 35, 0.085)",
      ink: "#261f23",
      inkSecondary: "#453d41",
      inkMuted: "#5e5659",
      inkSubtle: "#6a6265",
      pillBg: "#f3eee5",
      pillBorder: "rgba(38, 31, 35, 0.17)",
      pillHoverBorder: "#4338ca",
      badgeNeutralBg: "#ece6db",
      badgeNeutralFg: "#453d41",
      passBg: "#dcfce7",
      passFg: "#116338",
      passRowWash: "rgba(17, 99, 56, 0.055)",
      failBg: "#ffedd5",
      failFg: "#b43c0a",
      failRowWash: "rgba(180, 60, 10, 0.065)",
      amberBg: "#fef3c7",
      amberFg: "#9a4a06",
      overrideBg: "#e8e6ff",
      overrideFg: "#3730a3",
      accent: "#4338ca",
      linkDefault: "#6e6560",
      linkPillBg: "#fbf9f5",
      plotBg: "#f4efe6",
      plotGrid: "rgba(38, 31, 35, 0.07)",
      gaugeTrack: "#dfd8ca",
    },
    hud: {
      surface: "rgba(251, 249, 245, 0.94)",
      surfaceSolid: "#fbf9f5",
      surfaceElev: "#ece6db",
      border: "rgba(38, 31, 35, 0.15)",
      borderSubtle: "rgba(38, 31, 35, 0.085)",
      accentFg: "#ffffff",
      shadowSm: "0 3px 12px rgba(38, 31, 35, 0.08), 0 1px 2px rgba(38, 31, 35, 0.05)",
      shadowLg: "0 16px 40px rgba(38, 31, 35, 0.16)",
    },
  },

  "aubergine-tungsten": {
    id: "aubergine-tungsten",
    name: "Aubergine & Tungsten",
    polarity: "dark",
    swatches: ["#1c1522", "#281f30", "#f5a623"],
    palette: {
      bg: "#1c1522",
      dotMinor: "rgba(245, 238, 248, 0.12)",
      gridMajor: "rgba(245, 238, 248, 0.036)",
      cardBg: "#281f30",
      cardBgBlink: "#382a24",
      cardHeaderBg: "#31263b",
      cardBorder: "rgba(245, 238, 248, 0.13)",
      cardSelectedBorder: "#f5a623",
      cardShadow: "rgba(0, 0, 0, 0.38)",
      cardSelectedShadow: "rgba(245, 166, 35, 0.24)",
      divider: "rgba(245, 238, 248, 0.085)",
      ink: "#f5eef8",
      inkSecondary: "#d8cae2",
      inkMuted: "#b6a5c4",
      inkSubtle: "#a291b2",
      pillBg: "#201828",
      pillBorder: "rgba(245, 238, 248, 0.17)",
      pillHoverBorder: "#f5a623",
      badgeNeutralBg: "rgba(245, 238, 248, 0.1)",
      badgeNeutralFg: "#dfd3e8",
      passBg: "rgba(52, 211, 153, 0.18)",
      passFg: "#6ee7b7",
      passRowWash: "rgba(52, 211, 153, 0.08)",
      failBg: "rgba(251, 113, 133, 0.22)",
      failFg: "#fda4af",
      failRowWash: "rgba(251, 113, 133, 0.1)",
      amberBg: "rgba(245, 166, 35, 0.22)",
      amberFg: "#ffc35c",
      overrideBg: "rgba(245, 166, 35, 0.2)",
      overrideFg: "#ffbe4f",
      accent: "#f5a623",
      linkDefault: "#89769c",
      linkPillBg: "#31263b",
      plotBg: "#201828",
      plotGrid: "rgba(245, 238, 248, 0.07)",
      gaugeTrack: "rgba(245, 238, 248, 0.12)",
    },
    hud: {
      surface: "rgba(37, 28, 45, 0.93)",
      surfaceSolid: "#271e30",
      surfaceElev: "#362a42",
      border: "rgba(245, 238, 248, 0.14)",
      borderSubtle: "rgba(245, 238, 248, 0.085)",
      accentFg: "#1c1408",
      shadowSm: "0 4px 16px rgba(0, 0, 0, 0.42), 0 1px 2px rgba(0, 0, 0, 0.46)",
      shadowLg: "0 20px 50px rgba(0, 0, 0, 0.60)",
    },
  },

  "milled-titanium": {
    id: "milled-titanium",
    name: "Milled Titanium & Crimson",
    polarity: "light",
    swatches: ["#dce0e5", "#ffffff", "#d71921"],
    palette: {
      bg: "#dce0e5",
      dotMinor: "rgba(17, 18, 20, 0.16)",
      gridMajor: "rgba(17, 18, 20, 0.055)",
      cardBg: "#ffffff",
      cardBgBlink: "#fffbeb",
      cardHeaderBg: "#f4f6f8",
      cardBorder: "rgba(17, 18, 20, 0.18)",
      cardSelectedBorder: "#d71921",
      cardShadow: "rgba(17, 18, 20, 0.08)",
      cardSelectedShadow: "rgba(215, 25, 33, 0.18)",
      divider: "rgba(17, 18, 20, 0.09)",
      ink: "#111214",
      inkSecondary: "#373c44",
      inkMuted: "#505660",
      inkSubtle: "#5f6672",
      pillBg: "#f2f4f7",
      pillBorder: "rgba(17, 18, 20, 0.18)",
      pillHoverBorder: "#d71921",
      badgeNeutralBg: "#e9edf2",
      badgeNeutralFg: "#373c44",
      passBg: "#dcfce7",
      passFg: "#0e6b43",
      passRowWash: "rgba(14, 107, 67, 0.055)",
      failBg: "#fee2e2",
      failFg: "#b31219",
      failRowWash: "rgba(179, 18, 25, 0.065)",
      amberBg: "#fef3c7",
      amberFg: "#9a4a06",
      overrideBg: "#fde8e9",
      overrideFg: "#b31219",
      accent: "#d71921",
      linkDefault: "#646b75",
      linkPillBg: "#ffffff",
      plotBg: "#f4f6f8",
      plotGrid: "rgba(17, 18, 20, 0.075)",
      gaugeTrack: "#d8dde4",
    },
    hud: {
      surface: "rgba(255, 255, 255, 0.94)",
      surfaceSolid: "#ffffff",
      surfaceElev: "#e9edf2",
      border: "rgba(17, 18, 20, 0.16)",
      borderSubtle: "rgba(17, 18, 20, 0.085)",
      accentFg: "#ffffff",
      shadowSm: "0 2px 10px rgba(17, 18, 20, 0.08), 0 1px 2px rgba(17, 18, 20, 0.05)",
      shadowLg: "0 16px 40px rgba(17, 18, 20, 0.16)",
    },
  },
};

export const THEME_LIST: ThemeDefinition[] = Object.values(THEMES);

export function getTheme(id: ThemeId): ThemeDefinition {
  return THEMES[id] ?? THEMES[DEFAULT_THEME_ID];
}

export function loadSavedThemeId(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && saved in THEMES) return saved as ThemeId;
  } catch {
    // Ignore storage access errors (sandboxed iframes / private mode).
  }
  return DEFAULT_THEME_ID;
}

export function cycleTheme(current: ThemeId): ThemeId {
  const idx = THEME_LIST.findIndex((t) => t.id === current);
  return THEME_LIST[(idx + 1) % THEME_LIST.length].id;
}

export function applyTheme(id: ThemeId): ThemeDefinition {
  const def = getTheme(id);
  const root = document.documentElement;
  root.dataset.theme = def.polarity;
  root.dataset.themeId = def.id;

  const p = def.palette;
  const h = def.hud;
  const vars: Record<string, string> = {
    "--bg": p.bg,
    "--surface": h.surface,
    "--surface-solid": h.surfaceSolid,
    "--surface-elev": h.surfaceElev,
    "--border": h.border,
    "--border-subtle": h.borderSubtle,
    "--ink": p.ink,
    "--muted": p.inkMuted,
    "--accent": p.accent,
    "--accent-fg": h.accentFg,
    "--pass": p.passFg,
    "--pass-bg": p.passBg,
    "--fail": p.failFg,
    "--fail-bg": p.failBg,
    "--amber": p.amberFg,
    "--shadow-sm": h.shadowSm,
    "--shadow-lg": h.shadowLg,
  };
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, def.id);
  } catch {
    // Ignore storage access errors.
  }
  return def;
}

export const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_SMALL = '500 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_SMALL_BOLD = '600 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_MONO = '400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_SEMIBOLD = '600 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_ITALIC = 'italic 400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_BOLD = '600 10.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';

export function subsystemCode(tags: string[]): string | null {
  if (tags.includes("thermal")) return "THM";
  if (tags.includes("power")) return "PWR";
  if (tags.includes("habitat")) return "HAB";
  if (tags.length > 0) return tags[0].slice(0, 3).toUpperCase();
  return null;
}

export function subsystemAccent(tags: string[]): string {
  if (tags.includes("thermal")) return "#06b6d4";
  if (tags.includes("power")) return "#f59e0b";
  if (tags.includes("habitat")) return "#6366f1";
  return "#64748b";
}

export function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxW) end--;
  return `${text.slice(0, end)}…`;
}

export function drawRightBadge(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  centerY: number,
  text: string,
  bg: string,
  fg: string,
  border?: string,
): number {
  ctx.font = FONT_MONO_BOLD;
  const tw = ctx.measureText(text).width;
  const pw = tw + 10;
  const ph = 16;
  const px = rightX - pw;
  const py = centerY - ph / 2;
  roundRect(ctx, px, py, pw, ph, 4.5);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = fg;
  ctx.textBaseline = "middle";
  ctx.fillText(text, px + 5, centerY + 0.5);
  return px;
}

export function roundRect(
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
