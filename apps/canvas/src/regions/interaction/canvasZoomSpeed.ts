/** Relative button steps and scale factors per 100px of normalized wheel delta. */
export const CANVAS_ZOOM_SPEEDS = {
  fine: { label: "Fine", step: 1.025, wheel: 1.06 },
  standard: { label: "Standard", step: 1.05, wheel: 1.12 },
  fast: { label: "Fast", step: 1.1, wheel: 1.25 },
} as const;
export type CanvasZoomSpeed = keyof typeof CANVAS_ZOOM_SPEEDS;
export const CANVAS_ZOOM_SPEED_STORAGE = "manifold.canvas-zoom-speed.v1";

export function isCanvasZoomSpeed(value: unknown): value is CanvasZoomSpeed {
  return typeof value === "string" && Object.hasOwn(CANVAS_ZOOM_SPEEDS, value);
}
