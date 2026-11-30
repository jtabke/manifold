import type { InkPoint, Mark } from "./drawing.ts";
import type { Bounds } from "./drawingGeometry.ts";
import type { Point } from "./document.ts";

const extents = new WeakMap<
  Mark,
  { left: number; top: number; right: number; bottom: number }
>();

/** Positive resize preserves the extrema. Clamp only after projection, as with materialized points. */
export function inkBounds(mark: Mark, scale?: Point, offset?: Point): Bounds {
  let box = extents.get(mark);
  if (!box) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const p of mark.points) {
      left = Math.min(left, p.x);
      top = Math.min(top, p.y);
      right = Math.max(right, p.x);
      bottom = Math.max(bottom, p.y);
    }
    box = { left, top, right, bottom };
    extents.set(mark, box);
  }
  const sx = scale?.x ?? 1,
    sy = scale?.y ?? 1;
  const left = box.left * sx + (offset?.x ?? 0),
    right = box.right * sx + (offset?.x ?? 0),
    top = box.top * sy + (offset?.y ?? 0),
    bottom = box.bottom * sy + (offset?.y ?? 0);
  return {
    x: left + 0,
    y: top + 0,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

type PenInk =
  | { dot: Point; outline?: never }
  | { dot?: never; outline: string };
export type InkPath = { centerline: string } & (PenInk | { highlight: string });

/** Encode projected centers once for paint and hit testing. The pen normal is
 * calculated after projection so pressure still controls an unscaled world width. */
export function inkPath(
  points: readonly InkPoint[],
  width: number,
  pen: boolean,
  scale?: Point,
  includeHit = true,
): InkPath {
  const sx = scale?.x ?? 1,
    sy = scale?.y ?? 1;
  const centers: string[] = [],
    left: string[] = [],
    right: string[] = [];
  let current = points[0];
  const firstX = current.x * sx,
    firstY = current.y * sy;
  const last = pen ? points[points.length - 1] : undefined;
  const stationary =
    last &&
    last.x * sx === firstX &&
    last.y * sy === firstY &&
    points.every((p) => p.x * sx === firstX && p.y * sy === firstY);
  let ax = firstX,
    ay = firstY,
    x = firstX,
    y = firstY;
  for (let i = 0; i < points.length; i++) {
    if (includeHit || !pen) centers.push(`${x},${y}`);
    const next = i + 1 < points.length ? points[i + 1] : current;
    const bx = next.x * sx,
      by = next.y * sy;
    if (pen && !stationary) {
      const dx = bx - ax,
        dy = by - ay;
      const length = Math.hypot(dx, dy) || 1;
      const r = (width * (0.2 + current.pressure * 0.8)) / 2;
      const ox = (dy / length) * r,
        oy = (dx / length) * r;
      left.push(`${x - ox},${y + oy}`);
      right.push(`${x + ox},${y - oy}`);
    }
    current = next;
    ax = x;
    ay = y;
    x = bx;
    y = by;
  }
  const centerline = centers.join(" ");
  if (!pen) return { centerline, highlight: `${centerline} ${centers.at(-1)}` };
  return stationary
    ? { centerline, dot: { x: firstX, y: firstY } }
    : {
        centerline,
        outline: `M${left.join(" L")} L${right.reverse().join(" L")} Z`,
      };
}
