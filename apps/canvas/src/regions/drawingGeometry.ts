/** Geometry is derived from immutable entries; visual references never imply computation. */
import * as f from "@manifold/foundation";
import { curveHull, flattenCurve, isCurve } from "./drawingCurves.ts";
import type { Point } from "./document.ts";
import { frameBounds, type CanvasFrame } from "./selection.ts";
import { withAreaMembers } from "./drawingScale.ts";
import { inkBounds } from "./drawingInk.ts";
import type {
  Anchor,
  DrawingEntry,
  DrawingEdit,
  InkPoint,
  Mark,
} from "./drawing.ts";
const isInk = (kind: string) => kind === "pen" || kind === "highlighter";
export type Bounds = Point & { width: number; height: number };
export function pointBounds(
  points: Iterable<Point>,
  offset: Point = { x: 0, y: 0 },
): Bounds {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return {
    x: left + offset.x,
    y: top + offset.y,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}
export function inside(p: Point, polygon: readonly Point[]) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      result = !result;
  }
  return result;
}
const unit = (value: number) => Math.max(0, Math.min(1, value));
function distance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const t = unit(
    ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
  );
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}
function segmentDistance(a: Point, b: Point, c: Point, d: Point) {
  const x = b.x - a.x,
    y = b.y - a.y,
    u = d.x - c.x,
    v = d.y - c.y;
  const denominator = x * v - y * u;
  if (denominator) {
    const t = ((c.x - a.x) * v - (c.y - a.y) * u) / denominator;
    const s = ((c.x - a.x) * y - (c.y - a.y) * x) / denominator;
    if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return 0;
  }
  return Math.min(
    distance(a, c, d),
    distance(b, c, d),
    distance(c, a, b),
    distance(d, a, b),
  );
}
/** Slab clipping rejects diagonal near-misses without sampling along long sweeps. */
function crossesBounds(a: Point, b: Point, box: Bounds, margin: number) {
  let enter = 0,
    exit = 1;
  for (const [axis, size] of [
    ["x", "width"],
    ["y", "height"],
  ] as const) {
    const start = a[axis],
      delta = b[axis] - start;
    const low = box[axis] - margin,
      high = box[axis] + box[size] + margin;
    if (!delta) {
      if (start < low || start > high) return false;
    } else {
      const t = (low - start) / delta,
        u = (high - start) / delta;
      enter = Math.max(enter, Math.min(t, u));
      exit = Math.min(exit, Math.max(t, u));
      if (enter > exit) return false;
    }
  }
  return true;
}
type PositionedMark = { mark: Mark; view: Point };
export type MarkGeometry = { points: InkPoint[]; bounds: Bounds };
type CachedGeometry = MarkGeometry | { points: undefined; bounds: Bounds };
const scenes = new WeakMap<readonly DrawingEntry[], DrawingGeometry>();
// Bounds-only entries upgrade to full geometry without changing bounds identity.
// Non-connector geometry survives unrelated edits and selection previews.
const fixed = new WeakMap<PositionedMark, CachedGeometry>();
// A view move doesn't revise the connector. Its endpoints are inputs to the
// projection too, including during group/selection previews.
const connected = new WeakMap<
  PositionedMark,
  {
    start?: DrawingEntry;
    end?: DrawingEntry;
    geometry: MarkGeometry;
  }
>();
const frames = new WeakMap<Bounds, CanvasFrame>();
const flattened = new WeakMap<PositionedMark, Point[]>();
const boundsPoints = (mark: Mark) =>
  isCurve(mark.kind) ? curveHull(mark.kind, mark.points) : mark.points;
/** Match bounds of translated points exactly, without allocating/freeze-walking those points. */
function translatedBounds(points: readonly Point[], offset: Point): Bounds {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const p of points) {
    const x = p.x + offset.x,
      y = p.y + offset.y;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  // pointBounds applies its default zero offset, which also normalizes negative zero.
  return {
    x: left + 0,
    y: top + 0,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}
export function drawingGeometry(entries: readonly DrawingEntry[]) {
  let scene = scenes.get(entries);
  if (!scene) {
    scene = new DrawingGeometry(entries);
    scenes.set(entries, scene);
  }
  return scene;
}
class DrawingGeometry {
  readonly byId: ReadonlyMap<string, DrawingEntry>;
  readonly entries: readonly DrawingEntry[];
  private frameList?: readonly CanvasFrame[];
  // Projection and its caches belong to the display scene, not to its entry marks.
  private readonly inkProjection?: {
    scales: ReadonlyMap<string, Point>;
    geometry: WeakMap<PositionedMark, CachedGeometry>;
  };
  frame(entry: DrawingEntry) {
    const bounds = this.bounds(entry);
    let frame = frames.get(bounds);
    if (!frame) {
      frame = Object.freeze({ id: entry.id, kind: "drawing", ...bounds });
      frames.set(bounds, frame);
    }
    return frame;
  }
  get frames() {
    return (this.frameList ??= Object.freeze(
      this.entries.map((entry) => this.frame(entry)),
    ));
  }
  constructor(
    entries: readonly DrawingEntry[],
    inkScales?: ReadonlyMap<string, Point>,
  ) {
    if (inkScales)
      this.inkProjection = { scales: inkScales, geometry: new WeakMap() };
    this.entries = entries;
    this.byId = new Map(entries.map((e) => [e.id, e]));
  }
  inkScale(e: PositionedMark) {
    return this.inkProjection &&
      "id" in e &&
      typeof e.id === "string" &&
      this.byId.get(e.id) === e
      ? this.inkProjection.scales.get(e.id)
      : undefined;
  }
  geometry(e: PositionedMark): MarkGeometry {
    const connector = e.mark.kind === "connector",
      start = e.mark.start
        ? this.byId.get(e.mark.start.target.item)
        : undefined,
      end = e.mark.end ? this.byId.get(e.mark.end.target.item) : undefined;
    const previous = connector && connected.get(e);
    if (previous && previous.start === start && previous.end === end)
      return previous.geometry;
    const scale = this.inkScale(e),
      cache = scale ? this.inkProjection!.geometry : fixed;
    let result = connector ? undefined : cache.get(e);
    if (!result || !result.points) {
      const bounds = result?.bounds;
      const points = e.mark.points.map((p, i) => {
        const anchor =
          e.mark.kind === "connector"
            ? i === 0
              ? e.mark.start
              : e.mark.end
            : null;
        const target = i === 0 ? start : end;
        if (!anchor || !target)
          return {
            ...p,
            x: p.x * (scale?.x ?? 1) + e.view.x,
            y: p.y * (scale?.y ?? 1) + e.view.y,
          };
        const b = this.bounds(target);
        return {
          x: b.x + anchor.u * b.width,
          y: b.y + anchor.v * b.height,
          pressure: 0.5,
        };
      });
      result = {
        points,
        bounds:
          bounds ??
          (isCurve(e.mark.kind)
            ? translatedBounds(boundsPoints(e.mark), e.view)
            : pointBounds(points)),
      };
      f.freeze(result);
      if (connector) connected.set(e, { start, end, geometry: result });
      else cache.set(e, result);
    }
    return result;
  }
  points(e: PositionedMark) {
    return this.geometry(e).points;
  }
  /** Preserve visible endpoints when detaching all anchors, or only removed targets. */
  detachedMark(e: PositionedMark, removed?: ReadonlySet<string>): Mark {
    const keep = (a: Anchor | null) =>
      a && removed && !removed.has(a.target.item) ? a : null;
    return {
      ...e.mark,
      points: this.points(e).map((p) => ({
        ...p,
        x: p.x - e.view.x,
        y: p.y - e.view.y,
      })),
      start: keep(e.mark.start),
      end: keep(e.mark.end),
    };
  }
  bounds(e: PositionedMark) {
    if (e.mark.kind === "connector") return this.geometry(e).bounds;
    const scale = this.inkScale(e),
      cache = scale ? this.inkProjection!.geometry : fixed;
    let result = cache.get(e);
    if (!result) {
      result = {
        points: undefined,
        bounds: f.freeze(
          isInk(e.mark.kind)
            ? inkBounds(e.mark, scale, e.view)
            : translatedBounds(boundsPoints(e.mark), e.view),
        ),
      };
      cache.set(e, result);
    }
    return result.bounds;
  }
  hit(e: DrawingEntry, p: Point, tolerance: number) {
    return this.sweptHit(e, p, p, tolerance);
  }
  sweptHit(e: DrawingEntry, from: Point, to: Point, tolerance: number) {
    const b = this.bounds(e),
      margin = tolerance + e.mark.width / 2;
    if (!crossesBounds(from, to, b, margin)) return false;
    if (e.mark.kind === "area") {
      const corners = [
        { x: b.x, y: b.y },
        { x: b.x + b.width, y: b.y },
        { x: b.x + b.width, y: b.y + b.height },
        { x: b.x, y: b.y + b.height },
      ];
      return corners.some(
        (a, i) => segmentDistance(from, to, a, corners[(i + 1) % 4]) <= margin,
      );
    }
    if (["rectangle", "text"].includes(e.mark.kind)) return true;
    if (e.mark.kind === "ellipse") {
      const normalize = (p: Point) => ({
        x: (p.x - b.x - b.width / 2) / (b.width / 2 + margin),
        y: (p.y - b.y - b.height / 2) / (b.height / 2 + margin),
      });
      return distance({ x: 0, y: 0 }, normalize(from), normalize(to)) <= 1;
    }
    let points: readonly Point[] = this.points(e);
    if (isCurve(e.mark.kind)) {
      let cached = flattened.get(e);
      if (!cached) {
        cached = flattenCurve(e.mark.kind, points);
        flattened.set(e, cached);
      }
      points = cached;
      tolerance += 0.25;
    }
    const hitMargin = tolerance + e.mark.width / 2,
      stationary = from.x === to.x && from.y === to.y;
    return points.some(
      (a, i) =>
        (stationary
          ? distance(from, a, points[i + 1] || a)
          : segmentDistance(from, to, a, points[i + 1] || a)) <= hitMargin,
    );
  }
  pick(
    p: Point,
    tolerance: number,
    shapesOnly = false,
    visible = this.entries,
  ) {
    for (let i = visible.length - 1; i >= 0; i--) {
      const e = visible[i];
      if (
        (!shapesOnly || ["rectangle", "ellipse"].includes(e.mark.kind)) &&
        this.hit(e, p, tolerance)
      )
        return e;
    }
  }
  anchor(
    p: Point,
    document: string,
    tolerance: number,
    visible = this.entries,
  ): Anchor | null {
    const e = this.pick(p, tolerance, true, visible);
    if (!e) return null;
    const b = this.bounds(e),
      u = unit((p.x - b.x) / b.width),
      v = unit((p.y - b.y) / b.height);
    const target = f.reference(document, e.id);
    if (e.mark.kind === "ellipse") {
      const angle = Math.atan2((v - 0.5) * 2, (u - 0.5) * 2);
      return {
        target,
        u: 0.5 + Math.cos(angle) / 2,
        v: 0.5 + Math.sin(angle) / 2,
      };
    }
    const edge = [u, 1 - u, v, 1 - v].indexOf(Math.min(u, 1 - u, v, 1 - v));
    return {
      target,
      u: edge === 0 ? 0 : edge === 1 ? 1 : u,
      v: edge === 2 ? 0 : edge === 3 ? 1 : v,
    };
  }
  private selected(ids: ReadonlySet<string>) {
    return [...ids].flatMap((id) => {
      const e = this.byId.get(id);
      return e ? [e] : [];
    });
  }
  selectionBounds(ids: ReadonlySet<string>) {
    return ids.size
      ? frameBounds(
          this.selected(withAreaMembers(this.entries, ids)).map((e) =>
            this.bounds(e),
          ),
        )
      : undefined;
  }
  transform(ids: ReadonlySet<string>, start: Point, resize: boolean) {
    return this.selectionTransform(ids, start, resize).edits;
  }
  selectionTransform(ids: ReadonlySet<string>, start: Point, resize: boolean) {
    ids = withAreaMembers(this.entries, ids);
    const entries = this.selected(ids);
    const bounds = resize
      ? frameBounds(entries.map((e) => this.bounds(e)))
      : undefined;
    // Resolve detached connectors and the selection once, not once per pointer sample.
    const selected = entries.map((entry) => {
      const m = entry.mark;
      const detach =
        m.kind === "connector" &&
        (m.start || m.end) &&
        ![m.start, m.end].some((a) => a && ids.has(a.target.item));
      return { entry, mark: detach ? this.detachedMark(entry) : m };
    });
    const project = (
      end: Point,
      inkScales?: Map<string, Point>,
    ): DrawingEdit[] => {
      const dx = end.x - start.x,
        dy = end.y - start.y;
      const scale =
        resize && bounds
          ? {
              x: Math.max(8, bounds.width + dx) / bounds.width,
              y: Math.max(8, bounds.height + dy) / bounds.height,
            }
          : undefined;
      return selected.map(({ entry, mark }) => {
        let at = { x: entry.view.x + dx, y: entry.view.y + dy };
        if (scale && bounds) {
          at = {
            x: bounds.x + (entry.view.x - bounds.x) * scale.x,
            y: bounds.y + (entry.view.y - bounds.y) * scale.y,
          };
          if (inkScales && isInk(mark.kind)) {
            if (scale.x !== 1 || scale.y !== 1) inkScales.set(entry.id, scale);
          } else {
            mark = {
              ...mark,
              points: mark.points.map((p) => ({
                ...p,
                x: p.x * scale.x,
                y: p.y * scale.y,
              })),
            };
          }
        }
        return { entry, at, ...(mark !== entry.mark ? { mark } : {}) };
      });
    };
    return {
      edits: (end: Point) => project(end),
      preview: (entries: readonly DrawingEntry[], end: Point) => {
        const inkScales = new Map<string, Point>();
        const shown = projectDrawings(
          entries,
          project(end, inkScales),
          inkScales,
        );
        return inkScales.size
          ? new DrawingGeometry(shown, inkScales)
          : drawingGeometry(shown);
      },
    };
  }
  place(positions: Record<string, Point>) {
    const placed = previewDrawings(
      this.entries,
      Object.entries(positions).flatMap(([id, at]) => {
        const entry = this.byId.get(id);
        if (!entry) return [];
        const bounds = this.bounds(entry);
        return [
          {
            entry,
            at: {
              x: entry.view.x + (at.x - bounds.x),
              y: entry.view.y + (at.y - bounds.y),
            },
          },
        ];
      }),
    );
    if (placed === this.entries) return this;
    return this.inkProjection
      ? new DrawingGeometry(placed, this.inkProjection.scales)
      : drawingGeometry(placed);
  }
}
export function previewDrawings(
  entries: readonly DrawingEntry[],
  edits: readonly DrawingEdit[],
) {
  return projectDrawings(entries, edits);
}
function projectDrawings(
  entries: readonly DrawingEntry[],
  edits: readonly DrawingEdit[],
  inkScales?: ReadonlyMap<string, Point>,
) {
  const changed = new Map(
    edits
      .filter(
        ({ entry, mark, at }) =>
          inkScales?.has(entry.id) ||
          (mark !== undefined && mark !== entry.mark) ||
          (at !== undefined &&
            (at.x !== entry.view.x || at.y !== entry.view.y)),
      )
      .map((e) => [e.entry.id, e]),
  );
  if (!changed.size) return entries;
  return entries.map((entry) => {
    const edit = changed.get(entry.id);
    return edit
      ? {
          ...entry,
          mark: edit.mark ?? entry.mark,
          view: { ...entry.view, ...edit.at },
        }
      : entry;
  });
}
/** Scene placements address world bounds, while marks store a local translation.
 * Keep the complete graph so connectors follow the displayed endpoints too. */
export function placeDrawings(
  scene: DrawingGeometry,
  positions: Record<string, Point>,
) {
  return scene.place(positions);
}
export function constrain(
  start: InkPoint,
  end: InkPoint,
  kind: string,
): InkPoint {
  const dx = end.x - start.x,
    dy = end.y - start.y;
  if (["line", "arrow"].includes(kind)) {
    const angle =
        (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4,
      length = Math.hypot(dx, dy);
    return {
      ...end,
      x: start.x + Math.cos(angle) * length,
      y: start.y + Math.sin(angle) * length,
    };
  }
  if (["rectangle", "ellipse"].includes(kind)) {
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    return {
      ...end,
      x: start.x + Math.sign(dx || 1) * size,
      y: start.y + Math.sign(dy || 1) * size,
    };
  }
  return end;
}
