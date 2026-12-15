export const CANVAS_THEMES = ["graphite", "classic"] as const;
export type CanvasTheme = (typeof CANVAS_THEMES)[number];
export const DEFAULT_CANVAS_THEME: CanvasTheme = "graphite";

export const themeAppearance = {
  graphite: {
    label: "Graphite",
    icon: "/manifold-aurora-small.svg",
    iconType: "image/svg+xml",
    browserColor: "#353c48",
  },
  classic: {
    label: "Classic",
    icon: "/manifold-logo-icon.png",
    iconType: "image/png",
    browserColor: "#222027",
  },
} satisfies Record<
  CanvasTheme,
  { label: string; icon: string; iconType: string; browserColor: string }
>;

export function canvasTheme(value: string | null): CanvasTheme {
  return CANVAS_THEMES.find((theme) => theme === value) ?? DEFAULT_CANVAS_THEME;
}
