import { CanvasThemeContext } from "../app/useCanvasTheme";
import {
  useContext,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowUp, ArrowDown, Plus, Trash2 } from "lucide-react";
import {
  type CustomVisualSpec,
  type VisualLayer,
  type VisualDatum,
  visualColors,
  visualData,
  visualMarks,
} from "../customVisual";
import type { LiveRow, LiveTable } from "../liveTable";
import type { LiveView } from "../liveView";
import { columnLabels } from "./LiveQueryEditor";
import { autoScale } from "./linkedScale";
import "../styles/customVisual.css";

type Value = VisualDatum["x"];
const width = 480,
  height = 236,
  left = 64,
  right = 455,
  top = 23,
  bottom = 205;
const compact = (v: Value) =>
  typeof v === "string" ? v : String(+v.toPrecision(5));
const short = (s: string, n: number) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
const palette = (i: number) => visualColors[i % visualColors.length];
const defaults = {
  point: 4,
  bar: 14,
  line: 2,
  rule: 2,
  text: 13,
  area: 0,
  rect: 0,
};

function scale(values: Value[], log = false) {
  if (values.some((v) => typeof v === "string")) {
    const categories = [...new Set(values)];
    const order = new Map(categories.map((v, i) => [v, i]));
    return {
      ticks: categories.filter(
        (_, i) => i % Math.ceil(categories.length / 5) === 0,
      ),
      ratio: (v: Value) => (order.get(v)! + 0.5) / categories.length,
      categories,
    };
  }
  let lo = Infinity,
    hi = -Infinity;
  for (const n of values as number[]) {
    if (n < lo) lo = n;
    if (n > hi) hi = n;
  }
  const axis = autoScale([lo, hi], log);
  if (!axis) throw Error("No plottable values on these axes.");
  return {
    bounds: lo === hi ? compact(lo) : compact(lo) + "–" + compact(hi),
    ticks: axis.ticks(5),
    value: axis.value,
    ratio: (v: Value) => axis.fraction(Number(v)),
  };
}

function mix(a: string, b: string, t: number) {
  const parts = [1, 3, 5].map((i) => {
    const lo = parseInt(a.slice(i, i + 2), 16),
      hi = parseInt(b.slice(i, i + 2), 16);
    return Math.round(lo + (hi - lo) * t);
  });
  return "rgb(" + parts.join(",") + ")";
}

function compose(table: LiveTable, spec: CustomVisualSpec) {
  const layers = visualData(table, spec);
  const columns = columnLabels(table);
  const axis = (k: "x" | "y", k2: "x2" | "y2", from: number, to: number) => {
    const domain: Value[] = [];
    const channels = new Set<number>();
    for (const { data, layer } of layers) {
      channels.add(layer[k]);
      if (layer[k2] !== undefined) channels.add(layer[k2]);
      for (const d of data) {
        domain.push(d[k]);
        if (d[k2] !== d[k]) domain.push(d[k2]);
      }
    }
    if (!domain.length)
      throw Error("No complete observations for these layers and scales.");
    const log = k === "x" ? spec.xLog : spec.yLog;
    const s = scale(domain, log);
    const names = [...channels].map((c) => columns[c]);
    const units = new Set([...channels].map((c) => table.units[c]));
    return {
      mixed: units.size > 1,
      label:
        (spec[k === "x" ? "xLabel" : "yLabel"] ?? names.join(" · ")) +
        (log ? " (log)" : ""),
      ticks: s.ticks,
      valueAt: s.value
        ? (pixel: number) => s.value((pixel - from) / (to - from))
        : undefined,
      position: (v: Value) => from + (to - from) * s.ratio(v),
    };
  };
  const X = axis("x", "x2", left, right),
    Y = axis("y", "y2", bottom, top);
  const names = new Map<number, number>();
  for (const { layer } of layers)
    if (!layer.name) names.set(layer.y, (names.get(layer.y) ?? 0) + 1);
  const series = layers.map(({ layer, data, color }, i) => {
    const { mark, sizeBy, colorBy } = layer;
    const name =
      layer.name ||
      ((names.get(layer.y) ?? 0) > 1
        ? columns[layer.y] + " · " + mark
        : columns[layer.y]);
    const colors =
      colorBy !== undefined && data.length
        ? scale(data.map((d) => d.colorValue!))
        : undefined;
    const sizes =
      sizeBy !== undefined && data.length
        ? scale(data.map((d) => d.sizeValue!))
        : undefined;
    const category = colors?.categories;
    const baseSize =
      layer.size ??
      (mark === "bar"
        ? Math.min(
            defaults.bar,
            (0.72 * (right - left)) / Math.max(1, data.length),
          )
        : defaults[mark]);
    const paint = (v: Value) => {
      if (!colors) return color;
      if (category) {
        const index = Math.floor(colors.ratio(v) * category.length);
        if (!index) return color;
        return index < visualColors.length
          ? palette(i + index)
          : `hsl(${(index * 137.508) % 360} 62% 66%)`;
      }
      return mix(color, palette(i + 2), colors.ratio(v));
    };
    const marks = data.map((d, j) => {
      const x = X.position(d.x),
        y = Y.position(d.y),
        x2 = X.position(d.x2),
        y2 = Y.position(d.y2),
        size = baseSize * (sizes ? 0.45 + 1.55 * sizes.ratio(d.sizeValue!) : 1);
      const previous = data[j - 1];
      const start =
        !d.breakBefore && previous?.row === d.row - 1 ? previous : d;
      const first = `M${x},${y}`;
      const path =
        mark === "line"
          ? first + `L${X.position(start.x)},${Y.position(start.y)}`
          : mark === "area"
            ? first +
              `L${X.position(start.x)},${Y.position(start.y)}V${Y.position(start.y2)}L${x},${y2}Z`
            : mark === "bar"
              ? `M${x - size / 2},${y}h${size}V${y2}h${-size}Z`
              : mark === "rule"
                ? first + `L${x2},${y2}`
                : mark === "rect"
                  ? first + `H${x2}V${y2}H${x}Z`
                  : undefined;
      return {
        row: d.row,
        breakBefore: d.breakBefore,
        x,
        y,
        x2,
        y2,
        size,
        path,
        color: paint(d.colorValue ?? 0),
        label: d.label === undefined ? undefined : short(compact(d.label), 28),
      };
    });
    const keys = [
      layer.x,
      layer.y,
      layer.x2,
      layer.y2,
      layer.text,
      colorBy,
      sizeBy,
    ];
    const channels = [
      ...new Set(keys.filter((k): k is number => k !== undefined)),
    ];
    const opacity = layer.opacity ?? (mark === "area" ? 0.32 : 0.93);
    const stroke = mark === "rule" || mark === "line";
    const ramp = colors && !category ? [color, palette(i + 2)] : undefined;
    const categories = category
      ?.slice(0, 6)
      .map((v) => ({ label: compact(v), color: paint(v) }));
    return {
      name,
      color,
      layer,
      marks,
      opacity,
      stroke,
      channels,
      ramp,
      colorRange: colors?.bounds,
      sizeRange: sizes?.bounds,
      categories,
      categoryCount: category?.length,
    };
  });
  return {
    X,
    Y,
    columns,
    series,
    dense: series.reduce((n, s) => n + s.marks.length, 0) > 700,
  };
}
type Scene = ReturnType<typeof compose>;
type Series = Scene["series"][number];
type Mark = Series["marks"][number];
type Choice = { layer: number; index: number };
type BrushRange = {
  x: number;
  y: number;
  xRange: [number, number];
  yRange: [number, number];
};
type Props = {
  linked?: boolean;
  brush?: { range?: BrushRange; select: (range: BrushRange) => void };
  table: LiveTable;
  spec: CustomVisualSpec;
  selection: LiveView["selection"];
  select: (sources: LiveRow["sources"], extend: boolean) => void;
};

function shape(s: Series, p: Mark) {
  if (p.label !== undefined)
    return (
      <text
        x={p.x}
        y={p.y - 11}
        paintOrder="stroke"
        stroke="var(--canvas-bg)"
        strokeWidth={3}
        textAnchor="middle"
        fontSize={p.size}
        fill={p.color}
      >
        {p.label}
      </text>
    );
  if (!p.path) return <circle cx={p.x} cy={p.y} r={p.size} fill={p.color} />;
  return (
    <>
      <path
        d={p.path}
        fill={s.stroke ? "none" : p.color}
        stroke={s.stroke ? p.color : "none"}
        strokeWidth={p.size}
        strokeLinecap="round"
      />
      {(s.stroke || s.layer.mark === "area") && (
        <circle cx={p.x} cy={p.y} r={5} fill="transparent" />
      )}
    </>
  );
}

// Draw the same projected paths into a single backing store for dense series.
// The overlay remains vector text and keeps an address for every source row.
const DenseMarks = memo(function DenseMarks({
  scene,
  chosen,
}: {
  scene: Scene;
  chosen: Set<number>;
}) {
  const theme = useContext(CanvasThemeContext);
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.setTransform(3, 0, 0, 3, 0, 0);
    c.clearRect(0, 0, width, height);
    c.lineCap = "round";
    c.textAlign = "center";
    const background = getComputedStyle(c.canvas).getPropertyValue(
      "--canvas-bg",
    );
    for (const s of scene.series) {
      // Shared edges must be rasterized together. Drawing subpixel strips
      // one at a time lets their antialiased edges dim the fill.
      if (s.layer.mark === "area" && s.layer.colorBy === undefined) {
        c.fillStyle = s.color;
        const visible: string[] = [],
          dimmed: string[] = [];
        for (const p of s.marks)
          (chosen.size && !chosen.has(p.row) ? dimmed : visible).push(p.path!);
        c.globalAlpha = s.opacity;
        if (visible.length) c.fill(new Path2D(visible.join("")));
        if (dimmed.length) {
          c.globalAlpha = s.opacity * 0.25;
          c.fill(new Path2D(dimmed.join("")));
        }
        continue;
      }
      for (const p of s.marks) {
        c.globalAlpha =
          s.opacity * (chosen.size && !chosen.has(p.row) ? 0.25 : 1);
        c.fillStyle = c.strokeStyle = p.color;
        if (p.label !== undefined) {
          c.font = p.size + "px sans-serif";
          c.lineWidth = 3;
          c.strokeStyle = background;
          c.strokeText(p.label, p.x, p.y - 11);
          c.fillText(p.label, p.x, p.y - 11);
        } else if (p.path) {
          const path = new Path2D(p.path);
          if (s.stroke) {
            c.lineWidth = p.size;
            c.stroke(path);
          } else c.fill(path);
        } else {
          c.beginPath();
          c.arc(p.x, p.y, p.size, 0, 2 * Math.PI);
          c.fill();
        }
      }
    }
  }, [scene, chosen, theme]);
  return <canvas aria-hidden ref={ref} width={width * 3} height={height * 3} />;
});

function nearest(scene: Scene, x: number, y: number) {
  let best: Choice | undefined,
    min = 100;
  const clamp = (v: number, a: number, b: number) =>
    Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
  for (let layer = scene.series.length - 1; layer >= 0; layer--) {
    const {
      marks,
      layer: { mark },
    } = scene.series[layer];
    for (let i = 0; i < marks.length; i++) {
      const p = marks[i];
      let dx = p.x - x,
        dy = p.y - y;
      if (mark === "bar" || mark === "rect") {
        if (mark === "rect") dx = clamp(x, p.x, p.x2) - x;
        else if (Math.abs(dx) > p.size / 2)
          dx = Math.sign(dx) * (Math.abs(dx) - p.size / 2);
        else dx *= 0.01;
        dy = clamp(y, p.y, p.y2) - y;
      } else if (mark === "area") {
        const prev = marks[i - 1];
        if (!p.breakBefore && prev?.row === p.row - 1 && prev.x !== p.x) {
          const t = clamp((x - prev.x) / (p.x - prev.x), 0, 1);
          dx = prev.x + t * (p.x - prev.x) - x;
          dy =
            clamp(
              y,
              prev.y + t * (p.y - prev.y),
              prev.y2 + t * (p.y2 - prev.y2),
            ) - y;
        }
      } else if (mark === "rule") {
        const a = p.x2 - p.x,
          b = p.y2 - p.y;
        const t = clamp(-(dx * a + dy * b) / (a * a + b * b || 1), 0, 1);
        dx += a * t;
        dy += b * t;
      } else if (mark === "text") {
        dy -= 11 + p.size / 3;
        dx = Math.max(0, Math.abs(dx) - (p.label?.length ?? 0) * p.size * 0.25);
      }
      const distance = dx * dx + dy * dy;
      if (distance < min) {
        min = distance;
        best = { layer, index: i };
        if (!min) return best;
      }
    }
  }
  return best;
}
const sourceKey = (s: LiveRow["sources"][number]) => s.id + "~" + s.row;
function drawChoice(
  scene: Scene,
  table: LiveTable,
  selection: Props["selection"],
) {
  const selected = new Set(selection?.map(sourceKey));
  const chosen = new Set<number>();
  if (selected.size)
    table.rows.forEach((r, i) => {
      if (r.sources.some((s) => selected.has(sourceKey(s)))) chosen.add(i);
    });
  const addresses: Choice[] = [];
  let initial: Choice | undefined;
  scene.series.forEach((s, layer) => {
    s.marks.forEach((p, index) => {
      if (chosen.has(p.row)) initial ??= { layer, index };
    });
    if (s.marks.length) addresses.push({ layer, index: 0 });
  });
  return { chosen, initial: initial ?? addresses[0], addresses };
}
export function CustomVisual(props: Props) {
  const { table, spec } = props;
  const scene = useMemo(() => {
    try {
      return compose(table, spec);
    } catch (error) {
      return (error as Error).message;
    }
  }, [table, spec]);
  if (typeof scene === "string") return <small>{scene}</small>;
  return <Chart {...props} scene={scene} />;
}
type PlotEvent = React.PointerEvent<SVGSVGElement>;
function position(e: PlotEvent) {
  const matrix = e.currentTarget.getScreenCTM();
  if (!matrix) return;
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
}

// Use the numeric scale of the rendered chart, including its log transform.
// Capturing on the pressed SVG element preserves ordinary mark clicks while
// allowing a brush that starts on a mark to finish outside the plot.
function useBrush(scene: Scene, brush: Props["brush"]) {
  const { X, Y, series } = scene;
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      series.findIndex(
        ({ layer }) => layer.x === brush?.range?.x && layer.y === brush.range.y,
      ),
    ),
  );
  const [drag, setDrag] = useState<{
    id: number;
    start: DOMPoint;
    end: DOMPoint;
    scene: Scene;
    x: number;
    y: number;
  }>();
  const suppressClick = useRef(false);
  const enabled = brush && !!X.valueAt && !!Y.valueAt;
  const layer = series[index]?.layer ?? series[0].layer;
  const range = enabled && brush.range;
  const moving = drag && drag.scene === scene && enabled ? drag : undefined;
  const start =
    moving?.start ??
    (range
      ? { x: X.position(range.xRange[0]), y: Y.position(range.yRange[0]) }
      : undefined);
  const end =
    moving?.end ??
    (range
      ? { x: X.position(range.xRange[1]), y: Y.position(range.yRange[1]) }
      : undefined);
  const clampX = (n: number) => Math.max(left, Math.min(right, n));
  const clampY = (n: number) => Math.max(top, Math.min(bottom, n));
  const rect = start && end && (
    <rect
      className="cv-brush"
      pointerEvents="none"
      x={clampX(Math.min(start.x, end.x))}
      y={clampY(Math.min(start.y, end.y))}
      width={Math.abs(clampX(start.x) - clampX(end.x))}
      height={Math.abs(clampY(start.y) - clampY(end.y))}
    />
  );
  const down = (e: PlotEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    suppressClick.current = false;
    if (!enabled || e.shiftKey) return;
    const p = position(e);
    if (!p) return;
    // Leave a little room around the axes to include observations at a log-scale edge.
    if (
      p.x < left - 12 ||
      p.x > right + 12 ||
      p.y < top - 12 ||
      p.y > bottom + 12
    )
      return;
    (e.target as Element).setPointerCapture(e.pointerId);
    setDrag({
      id: e.pointerId,
      start: p,
      end: p,
      scene,
      x: layer.x,
      y: layer.y,
    });
  };
  const move = (e: PlotEvent) => {
    if (moving?.id !== e.pointerId) return false;
    const end = position(e);
    if (end) setDrag({ ...moving, end });
    return true;
  };
  const up = (e: PlotEvent) => {
    if (moving?.id !== e.pointerId || !brush || !X.valueAt || !Y.valueAt)
      return false;
    setDrag(undefined);
    const end = position(e);
    if (!end) return true;
    const { start, x, y } = moving;
    if (Math.hypot(end.x - start.x, end.y - start.y) < 4) return false;
    suppressClick.current = true;
    brush.select({
      x,
      y,
      xRange: [
        X.valueAt(Math.min(start.x, end.x)),
        X.valueAt(Math.max(start.x, end.x)),
      ],
      yRange: [
        Y.valueAt(Math.max(start.y, end.y)),
        Y.valueAt(Math.min(start.y, end.y)),
      ],
    });
    return true;
  };
  const cancel = (e: PlotEvent) => {
    if (moving?.id === e.pointerId) setDrag(undefined);
  };
  const hint = enabled && (
    <label className="cv-brush-hint">
      Drag to filter by range
      {series.some((s) => s.layer.x !== layer.x || s.layer.y !== layer.y) && (
        <select
          aria-label="Range layer"
          value={index}
          onChange={(e) => setIndex(Number(e.target.value))}
        >
          {series.map((s, i) => (
            <option key={i} value={i}>
              {i + 1} · {s.name}
            </option>
          ))}
        </select>
      )}
    </label>
  );
  return { enabled, down, move, up, cancel, hint, rect, suppressClick };
}

function Chart({
  linked,
  brush,
  table,
  spec,
  selection,
  select,
  scene,
}: Props & { scene: Scene }) {
  const { X, Y, columns, series, dense } = scene;
  const { chosen, initial, addresses } = useMemo(
    () => drawChoice(scene, table, selection),
    [scene, table, selection],
  );
  const [probe, setProbe] = useState<{
    choice: Choice;
    selection: Props["selection"];
  }>();
  const last =
    probe && probe.selection === selection ? probe.choice : undefined;
  const active = last && series[last.layer]?.marks[last.index] ? last : initial;
  const layer = series[active.layer],
    point = layer.marks[active.index];
  const cursor = (choice: Choice) => setProbe({ choice, selection });
  const row = table.rows[point.row];
  const detail = (s: Series, index: number) => {
    const { values, sources } = table.rows[index];
    return [
      s.name,
      "Row " +
        sources[0].row +
        (sources.length > 1 ? " +" + (sources.length - 1) : ""),
      ...s.channels.map(
        (c) => columns[c] + " " + short(compact(values[c]!), 120),
      ),
    ].join(" · ");
  };
  const area = useBrush(scene, brush);
  const locate = (e: PlotEvent) => {
    const p = position(e);
    return p && nearest(scene, p.x, p.y);
  };
  const total = series.reduce(
    (n, s) => n + table.rows.length - s.marks.length,
    0,
  );
  return (
    <div className="cv-visual">
      {spec.legend !== false && (
        <div className="cv-legend">
          {series.map((s, i) => (
            <span key={i}>
              <i
                style={{
                  background: s.ramp
                    ? "linear-gradient(90deg," + s.ramp.join(",") + ")"
                    : s.color,
                }}
              />
              {s.name}
              {s.layer.colorBy !== undefined &&
                " · color by " + columns[s.layer.colorBy]}
              {s.colorRange && <small>{s.colorRange}</small>}
              {s.layer.sizeBy !== undefined &&
                " · size by " + columns[s.layer.sizeBy]}
              {s.sizeRange && <small>{s.sizeRange}</small>}
              {s.categories?.map((c, index) => (
                <small key={index}>
                  <i style={{ background: c.color }} />
                  {short(c.label, 16)}
                </small>
              ))}
              {(s.categoryCount ?? 0) > 6 && " +" + (s.categoryCount! - 6)}
            </span>
          ))}
        </div>
      )}
      {area.hint}
      <small>{Y.label}</small>
      <div className="cv-plot">
        <svg viewBox={`0 0 ${width} ${height}`} aria-hidden>
          {Y.ticks.map((v, i) => (
            <g key={i}>
              {spec.grid !== false && (
                <path
                  d={`M${left} ${Y.position(v)}H${right}`}
                  stroke="var(--canvas-border)"
                />
              )}
              <text x={left - 8} y={Y.position(v) + 4} textAnchor="end">
                {short(compact(v), 8)}
              </text>
            </g>
          ))}
          {X.ticks.map((v, i) => (
            <text key={i} x={X.position(v)} y={bottom + 20} textAnchor="middle">
              {short(compact(v), 10)}
            </text>
          ))}
        </svg>
        {dense && <DenseMarks scene={scene} chosen={chosen} />}
        <svg
          viewBox={`0 0 ${width} ${height}`}
          tabIndex={0}
          role="group"
          aria-label={
            Y.label +
            " by " +
            X.label +
            ". Left and right inspect rows. Up and down change layers. " +
            (linked
              ? "Enter filters linked views. Shift+Enter inspects the source."
              : "Enter selects. Shift+Enter toggles.")
          }
          onKeyDown={(e) => {
            const { index, layer: i } = active;
            if (
              e.key === "ArrowLeft" ||
              e.key === "ArrowRight" ||
              e.key === "Home" ||
              e.key === "End"
            ) {
              const next =
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? layer.marks.length - 1
                    : index + (e.key === "ArrowRight" ? 1 : -1);
              cursor({
                layer: i,
                index: Math.max(0, Math.min(layer.marks.length - 1, next)),
              });
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              const n = addresses.findIndex((a) => a.layer === i);
              const j =
                addresses[
                  (n + addresses.length + (e.key === "ArrowDown" ? 1 : -1)) %
                    addresses.length
                ].layer;
              const match = series[j].marks.findIndex(
                (p) => p.row === point.row,
              );
              cursor({ layer: j, index: Math.max(0, match) });
            } else if (e.key === "Enter" || e.key === " ")
              select(row.sources, e.shiftKey);
            else return;
            e.preventDefault();
          }}
          style={area.enabled ? { touchAction: "none" } : undefined}
          onPointerDown={area.down}
          onPointerCancel={area.cancel}
          onLostPointerCapture={area.cancel}
          onClickCapture={(e) => {
            if (area.suppressClick.current) e.stopPropagation();
          }}
          onPointerMove={(e) => {
            if (area.move(e) || !dense) return;
            const next = locate(e);
            if (
              next &&
              (active.layer !== next.layer || active.index !== next.index)
            )
              cursor(next);
          }}
          onPointerUp={(e) => {
            if (e.button !== 0 || area.up(e) || !dense) return;
            const next = locate(e);
            if (next)
              select(
                table.rows[series[next.layer].marks[next.index].row].sources,
                e.shiftKey,
              );
          }}
        >
          {!dense &&
            series.map((s, i) => (
              <g key={i} data-layer={i}>
                {s.marks.map((p, j) => (
                  <g
                    key={p.row}
                    data-point={p.row}
                    data-chosen={chosen.has(p.row)}
                    opacity={
                      s.opacity * (chosen.size && !chosen.has(p.row) ? 0.25 : 1)
                    }
                    onPointerEnter={() => cursor({ layer: i, index: j })}
                    onClick={(e) =>
                      select(table.rows[p.row].sources, e.shiftKey)
                    }
                  >
                    <title>{detail(s, p.row)}</title>
                    {shape(s, p)}
                  </g>
                ))}
              </g>
            ))}
          {area.rect}
          <circle
            className="cv-focus"
            cx={point.x}
            cy={point.y}
            r={layer.layer.mark === "point" ? point.size + 3 : 6}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            pointerEvents="none"
          />
        </svg>
      </div>
      <small>{X.label}</small>
      <button
        type="button"
        className="lv-point"
        aria-live="polite"
        data-calculated-row={point.row}
        aria-pressed={chosen.has(point.row)}
        title={
          linked
            ? "Filter linked views. Shift-click to inspect."
            : "Select this row. Shift-click to toggle."
        }
        onClick={(e) => select(row.sources, e.shiftKey)}
      >
        {detail(layer, point.row)}
      </button>
      {(X.mixed || Y.mixed) && (
        <small>
          Mixed units on{" "}
          {X.mixed && Y.mixed ? "both axes" : X.mixed ? "X" : "Y"}. Values use
          their table units without conversion.
        </small>
      )}
      {total > 0 && (
        <small>
          {total} incomplete or out-of-scale {total === 1 ? "mark" : "marks"}{" "}
          skipped
        </small>
      )}
    </div>
  );
}

type EditorProps = {
  spec: CustomVisualSpec;
  columns: string[];
  change: (s: CustomVisualSpec) => void;
};
function setMark(
  layer: VisualLayer,
  mark: VisualLayer["mark"],
  count: number,
): VisualLayer {
  const { x2, y2, text, size: _s, sizeBy: _by, ...base } = layer;
  const next = { ...base, mark };
  const other = (column: number) => (column + 1) % Math.max(1, count);
  switch (mark) {
    case "rect":
      return { ...next, x2: x2 ?? other(next.x), y2: y2 ?? other(next.y) };
    case "rule":
      return {
        ...next,
        ...(x2 !== undefined ? { x2 } : {}),
        y2: y2 ?? other(next.y),
      };
    case "text":
      return { ...next, text: text ?? next.y };
    case "bar":
    case "area":
      if (y2 !== undefined) return { ...next, y2 };
  }
  return next;
}
export function CustomVisualEditor({ spec, columns, change }: EditorProps) {
  const { layers } = spec;
  const save = (next: VisualLayer[]) => change({ ...spec, layers: next });
  const move = (i: number, to: number) => {
    const next = layers.slice();
    next.splice(to, 0, ...next.splice(i, 1));
    save(next);
  };
  return (
    <section className="cv-editor">
      <div className="cv-tools">
        <strong>Layers</strong>
        <button
          type="button"
          onClick={() => {
            const prev = layers.at(-1)!;
            save([
              ...layers,
              {
                mark: prev.mark === "line" ? "point" : "line",
                x: prev.x,
                y: prev.y,
              },
            ]);
          }}
        >
          <Plus size={14} />
          Add layer
        </button>
      </div>
      {layers.map((layer, i) => {
        const title = "Layer " + (i + 1);
        const { mark } = layer;
        const update = (v: VisualLayer) =>
          save(layers.map((s, j) => (i === j ? v : s)));
        const set = (
          key: keyof VisualLayer,
          value: string | number | undefined,
        ) => {
          const next = { ...layer };
          if (value === undefined || value === "") delete next[key];
          else Object.assign(next, { [key]: value });
          update(next);
        };
        const dropdown = (
          name: string,
          key: "x" | "y" | "x2" | "y2" | "text" | "colorBy" | "sizeBy",
          empty?: string,
        ) => {
          const value = layer[key];
          return (
            <label>
              {name}
              <select
                aria-label={title + " " + name}
                value={value ?? ""}
                onChange={(e) =>
                  set(
                    key,
                    e.target.value === "" ? undefined : Number(e.target.value),
                  )
                }
              >
                {empty && <option value="">{empty}</option>}
                {value !== undefined && columns[value] === undefined && (
                  <option value={value}>Missing c{value}</option>
                )}
                {columns.map((c, j) => (
                  <option key={j} value={j}>
                    c{j} · {c}
                  </option>
                ))}
              </select>
            </label>
          );
        };
        const variable = mark !== "rect" && mark !== "area";
        return (
          <div className="cv-layer" key={i}>
            <div className="cv-tools">
              <strong>{title}</strong>
              <button
                type="button"
                disabled={!i}
                aria-label={"Move layer " + (i + 1) + " up"}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                disabled={i === layers.length - 1}
                aria-label={"Move layer " + (i + 1) + " down"}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown size={14} />
              </button>
              <button
                type="button"
                disabled={layers.length === 1}
                aria-label={"Remove layer " + (i + 1)}
                onClick={() => save(layers.filter((_, j) => i !== j))}
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="lv-fields">
              <label>
                Mark
                <select
                  aria-label={title + " mark"}
                  value={mark}
                  onChange={(e) =>
                    update(
                      setMark(
                        layer,
                        e.target.value as VisualLayer["mark"],
                        columns.length,
                      ),
                    )
                  }
                >
                  {visualMarks.map((v) => (
                    <option key={v} value={v}>
                      {v === "rect"
                        ? "Rectangle"
                        : v[0].toUpperCase() + v.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name
                <input
                  aria-label={title + " name"}
                  placeholder={columns[layer.y]}
                  maxLength={160}
                  value={layer.name ?? ""}
                  onChange={(e) => set("name", e.target.value)}
                />
              </label>
              {dropdown("X", "x")}
              {dropdown("Y", "y")}
              {(mark === "rule" || mark === "rect") &&
                dropdown(
                  "X end",
                  "x2",
                  mark === "rule" ? "Same as X" : undefined,
                )}
              {(mark === "rule" ||
                mark === "rect" ||
                mark === "area" ||
                mark === "bar") &&
                dropdown(
                  "Y end",
                  "y2",
                  mark === "rule"
                    ? "Same as Y"
                    : mark === "rect"
                      ? undefined
                      : "Zero",
                )}
              {mark === "text" && dropdown("Text", "text")}
            </div>
            <details>
              <summary>
                <i style={{ background: layer.color ?? palette(i) }} />
                Color, opacity{variable ? " and size" : ""}
              </summary>
              <div className="lv-fields">
                <label>
                  Color
                  <input
                    aria-label={title + " color"}
                    type="color"
                    value={layer.color ?? palette(i)}
                    onChange={(e) => set("color", e.target.value)}
                  />
                </label>
                {dropdown("Color by", "colorBy", "Fixed")}
                <label>
                  Opacity
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step="any"
                    aria-label={title + " opacity"}
                    value={layer.opacity ?? ""}
                    placeholder={mark === "area" ? "0.32" : "0.93"}
                    onChange={(e) =>
                      set(
                        "opacity",
                        e.target.value === ""
                          ? undefined
                          : Number(e.target.value),
                      )
                    }
                  />
                </label>
                {variable && (
                  <>
                    <label>
                      {mark === "point"
                        ? "Radius"
                        : mark === "text"
                          ? "Font size"
                          : "Width"}
                      <input
                        type="number"
                        min={0}
                        step="any"
                        aria-label={title + " size"}
                        placeholder={
                          mark === "bar" ? "Automatic" : String(defaults[mark])
                        }
                        value={layer.size ?? ""}
                        onChange={(e) =>
                          set(
                            "size",
                            e.target.value === ""
                              ? undefined
                              : Number(e.target.value),
                          )
                        }
                      />
                    </label>
                    {dropdown("Size by", "sizeBy", "Fixed")}
                  </>
                )}
              </div>
            </details>
          </div>
        );
      })}
      <details className="cv-axes">
        <summary>Axes and legend</summary>
        <div className="lv-fields">
          {(["xLabel", "yLabel"] as const).map((key, i) => (
            <label key={key}>
              {i ? "Y" : "X"} axis title
              <input
                value={spec[key] ?? ""}
                placeholder="Automatic"
                maxLength={160}
                onChange={(e) => {
                  const next = { ...spec };
                  if (e.target.value) next[key] = e.target.value;
                  else delete next[key];
                  change(next);
                }}
              />
            </label>
          ))}
        </div>
        <div className="cv-options">
          {(["xLog", "yLog", "grid", "legend"] as const).map((key, i) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={spec[key] ?? i > 1}
                onChange={(e) => change({ ...spec, [key]: e.target.checked })}
              />
              {["Log X", "Log Y", "Grid", "Legend"][i]}
            </label>
          ))}
        </div>
      </details>
    </section>
  );
}
