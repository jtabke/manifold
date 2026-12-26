/** Memoized SVG drawing mark renderers and direct-DOM scene movement preview. */
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { inkBounds, inkPath, type InkPath } from "../drawingInk";
import { curvePath, isCurve } from "../drawingCurves";
import type { Point } from "../document";
import { isInk, type DrawingEntry, type Mark } from "../drawing";
import {
  placeDrawings,
  pointBounds,
  type drawingGeometry,
  type MarkGeometry,
} from "../drawingGeometry";

type Geometry = ReturnType<typeof drawingGeometry>;
export type VisibleMarks = (
  entries: readonly DrawingEntry[],
) => readonly DrawingEntry[];
type FocusDrawing = (id: string) => void;
type DrawingKey = (e: ReactKeyboardEvent<SVGGElement>, id: string) => void;

export const InkView = memo(function InkView({
  mark,
  path,
}: {
  mark: Mark;
  path: InkPath;
}) {
  if ("highlight" in path)
    return (
      <polyline
        stroke={mark.color}
        strokeWidth={mark.width}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.3}
        points={path.highlight}
      />
    );
  return path.dot ? (
    <circle
      cx={path.dot.x}
      cy={path.dot.y}
      r={mark.width / 2}
      fill={mark.color}
    />
  ) : (
    <path d={path.outline} fill={mark.color} />
  );
});

export const MarkView = memo(function MarkView({
  mark: m,
  geometry,
}: {
  mark: Mark;
  geometry?: MarkGeometry;
}) {
  const points = geometry?.points ?? m.points,
    a = points[0],
    b = points[points.length - 1];
  const common = {
    stroke: m.color,
    strokeWidth: m.width,
    fill: "none",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (isInk(m.kind))
    return (
      <InkView
        mark={m}
        path={inkPath(points, m.width, m.kind === "pen", undefined, false)}
      />
    );
  if (isCurve(m.kind))
    return <path {...common} d={curvePath(m.kind, points)} />;
  const box = geometry?.bounds ?? pointBounds(points);
  if (m.kind === "area")
    return (
      <rect
        {...common}
        {...box}
        className="drawing-area-border"
        strokeDasharray="8 5"
        pointerEvents="none"
      />
    );
  if (m.kind === "rectangle") return <rect {...common} {...box} />;
  if (m.kind === "ellipse")
    return (
      <ellipse
        {...common}
        cx={box.x + box.width / 2}
        cy={box.y + box.height / 2}
        rx={box.width / 2}
        ry={box.height / 2}
      />
    );
  if (m.kind === "text") {
    const lines = m.text.split("\n"),
      lineHeight = box.height / lines.length;
    return (
      <text
        x={box.x}
        y={box.y + lineHeight * 0.75}
        fill={m.color}
        fontSize={lineHeight * 0.75}
        fontFamily="inherit"
      >
        {lines.map((line, i) => (
          <tspan key={i} x={box.x} dy={i ? lineHeight : 0}>
            {line || " "}
          </tspan>
        ))}
      </text>
    );
  }
  const angle = Math.atan2(b.y - a.y, b.x - a.x),
    size = Math.max(10, m.width * 4);
  return (
    <g>
      <line {...common} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      {["arrow", "connector"].includes(m.kind) && (
        <path
          {...common}
          d={`M${b.x - size * Math.cos(angle - 0.45)},${b.y - size * Math.sin(angle - 0.45)} L${b.x},${b.y} L${b.x - size * Math.cos(angle + 0.45)},${b.y - size * Math.sin(angle + 0.45)}`}
        />
      )}
    </g>
  );
});

const DrawingMark = memo(function DrawingMark({
  entry,
  index,
  selected,
  tabStop,
  dimensioned,
  shape,
  inkScale,
  zoom,
  focusDrawing,
  drawingKey,
}: {
  entry: DrawingEntry;
  index: number;
  selected: boolean;
  tabStop: boolean;
  dimensioned: boolean;
  shape?: MarkGeometry;
  inkScale?: Point;
  zoom: number;
  focusDrawing: FocusDrawing;
  drawingKey: DrawingKey;
}) {
  const renders = useRef(0);
  renders.current++;
  // Keep ink in local coordinates so translation and camera changes reuse its paths.
  const local = isInk(entry.mark.kind);
  const ink = useMemo(
    () =>
      local
        ? inkPath(
            entry.mark.points,
            entry.mark.width,
            entry.mark.kind === "pen",
            inkScale,
          )
        : undefined,
    [entry.mark, local, inkScale],
  );
  const bounds = useMemo(
    () => (local ? inkBounds(entry.mark, inkScale) : shape!.bounds),
    [entry.mark, local, inkScale, shape],
  );
  const hitPoints = useMemo(
    () =>
      ink?.centerline ??
      (["area", "rectangle", "text", "ellipse"].includes(entry.mark.kind) ||
      isCurve(entry.mark.kind)
        ? undefined
        : shape!.points.map((p) => `${p.x},${p.y}`).join(" ")),
    [entry.mark.kind, shape, ink],
  );
  const hitStroke = {
    className: "drawing-hit",
    fill: "none",
    stroke: "transparent",
    strokeWidth: entry.mark.width + 14 / zoom,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <g
      data-drawing-id={entry.id}
      data-drawing-kind={entry.mark.kind}
      data-drawing-renders={renders.current}
      className={`drawing-mark ${selected ? "is-selected" : ""}`}
      tabIndex={tabStop ? 0 : -1}
      role="button"
      aria-label={
        entry.mark.kind === "area"
          ? `${entry.mark.scale!.name} scaled drawing area (${entry.mark.scale!.unit})`
          : `${entry.mark.kind === "text" ? `Label: ${entry.mark.text}` : entry.mark.kind} drawing ${index + 1}`
      }
      aria-pressed={selected}
      aria-describedby={`drawing-keyboard-help${dimensioned ? ` dimension-${entry.id}` : ""}`}
      onFocus={() => focusDrawing(entry.id)}
      onKeyDown={(e) => drawingKey(e, entry.id)}
      transform={
        local ? `translate(${entry.view.x} ${entry.view.y})` : undefined
      }
    >
      <rect
        className="drawing-focus"
        x={bounds.x - 8 / zoom}
        y={bounds.y - 8 / zoom}
        width={bounds.width + 16 / zoom}
        height={bounds.height + 16 / zoom}
        strokeWidth={2 / zoom}
        strokeDasharray={`${3 / zoom} ${3 / zoom}`}
      />
      {entry.mark.kind === "area" ? (
        <rect
          {...bounds}
          fill="none"
          stroke="transparent"
          strokeWidth={14 / zoom}
          pointerEvents="stroke"
        />
      ) : ["rectangle", "text", "ellipse"].includes(entry.mark.kind) ? (
        <rect {...bounds} fill="transparent" />
      ) : isCurve(entry.mark.kind) ? (
        <path {...hitStroke} d={curvePath(entry.mark.kind, shape!.points)} />
      ) : (
        <polyline {...hitStroke} points={hitPoints} />
      )}
      {ink ? (
        <InkView mark={entry.mark} path={ink} />
      ) : (
        <MarkView mark={entry.mark} geometry={shape} />
      )}
    </g>
  );
});

export const DrawingMarks = memo(function DrawingMarks({
  entries,
  geometry,
  erased,
  zoom,
  selection,
  focusDrawing,
  drawingKey,
  focused,
}: {
  entries: readonly DrawingEntry[];
  geometry: Geometry;
  erased?: ReadonlySet<string>;
  zoom: number;
  selection: ReadonlySet<string>;
  focusDrawing: FocusDrawing;
  drawingKey: DrawingKey;
  focused: string | undefined;
}) {
  const tabStop = entries.some((e) => e.id === focused)
    ? focused
    : entries[0]?.id;
  return entries
    .filter((e) => !erased?.has(e.id))
    .map((entry, index) => {
      // Only dense ink needs local-path reuse; simple shapes/connectors keep shared world geometry.
      const local = isInk(entry.mark.kind);
      const scale =
        entry.mark.area && geometry.byId.get(entry.mark.area.item)?.mark.scale;
      const dimensioned =
        scale?.dimensions &&
        ["line", "arrow", "rectangle", "ellipse"].includes(entry.mark.kind) &&
        (selection.has(entry.id) ||
          scale.allDimensions ||
          !!entry.mark.dimensionPlacement);
      return (
        <DrawingMark
          key={entry.id}
          entry={entry}
          index={index}
          selected={selection.has(entry.id)}
          tabStop={entry.id === tabStop}
          dimensioned={!!dimensioned}
          shape={local ? undefined : geometry.geometry(entry)}
          inkScale={local ? geometry.inkScale(entry) : undefined}
          zoom={zoom}
          focusDrawing={focusDrawing}
          drawingKey={drawingKey}
        />
      );
    });
});

/** Shared mixed-object movement updates this SVG scene, not the worksheet shell.
 * Unchanged marks retain entry/geometry identity, including unrelated connectors. */
export function DrawingScenePreview({
  geometry,
  visibleMarks,
  surface,
  children,
}: {
  geometry: Geometry;
  visibleMarks: VisibleMarks;
  surface: RefObject<SVGSVGElement | null>;
  children: (entries: readonly DrawingEntry[], geometry: Geometry) => ReactNode;
}) {
  const [positions, setPositions] = useState<Record<string, Point>>({});
  useEffect(() => {
    const node = surface.current;
    const preview = (event: Event) =>
      setPositions((event as CustomEvent<Record<string, Point>>).detail);
    node?.addEventListener("canvasscenepreview", preview);
    return () => node?.removeEventListener("canvasscenepreview", preview);
  }, [surface]);
  const shown = useMemo(
    () => placeDrawings(geometry, positions),
    [geometry, positions],
  );
  const entries = useMemo(
    () => visibleMarks(shown.entries),
    [visibleMarks, shown],
  );
  return children(entries, shown);
}
