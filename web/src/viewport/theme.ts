export type ShadingLens = "schematic" | "margin" | "provenance" | "time";
export type ThemeMode = "light" | "dark";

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

export const LIGHT_THEME: ThemePalette = {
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
  inkMuted: "#52525b",
  inkSubtle: "#6b7280",
  pillBg: "#f8f7f3",
  pillBorder: "rgba(24, 24, 27, 0.16)",
  pillHoverBorder: "#0369a1",
  badgeNeutralBg: "#f1f0ea",
  badgeNeutralFg: "#3f3f46",
  passBg: "#dcfce7",
  passFg: "#15803d",
  passRowWash: "rgba(22, 163, 74, 0.055)",
  failBg: "#fee2e2",
  failFg: "#b91c1c",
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

export const DARK_THEME: ThemePalette = {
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
  inkMuted: "#9aa6ba",
  inkSubtle: "#8390a6",
  pillBg: "#121620",
  pillBorder: "rgba(255, 255, 255, 0.16)",
  pillHoverBorder: "#38bdf8",
  badgeNeutralBg: "rgba(255, 255, 255, 0.09)",
  badgeNeutralFg: "#cbd5e1",
  passBg: "rgba(34, 197, 94, 0.18)",
  passFg: "#4ade80",
  passRowWash: "rgba(34, 197, 94, 0.08)",
  failBg: "rgba(239, 68, 68, 0.22)",
  failFg: "#fca5a5",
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

export const FONT_SANS = '600 12px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_SMALL = '500 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_SMALL_BOLD = '600 10.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
export const FONT_MONO = '400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_SEMIBOLD = '600 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_ITALIC = 'italic 400 11.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';
export const FONT_MONO_BOLD = '600 10.5px "JetBrains Mono", "SF Mono", ui-monospace, monospace';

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
