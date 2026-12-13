import {
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { unitLabel } from "../../notebook/math";
import type { Page, Plot } from "../document";
import { createResponseView, responsePath } from "../comparisonResponse";
import { measurementSeries } from "../plotMeasurements";
import {
  plotOutputs,
  RESPONSE_COLORS,
  responseQuantity,
  sameResponseUnits,
} from "../responsePlot";
import { preferredWorksheetUnit } from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";
import { useValueGesture } from "../interaction/useValueGesture";
import { nearestPlotSample, PlotProbeReadout, usePlotProbe } from "./PlotProbe";
import { ProposedCaption } from "./ProposedPage";
import { autoScale, linkedScale } from "./linkedScale";
import "../styles/linkedPlot.css";

type Props = {
  page: Page;
  plot: Plot;
  contexts: [string] | [string, string];
  compact?: boolean;
  onValue?: (x: number, anchor: Element) => void;
  onRange?: (low: number, high: number) => void;
  proposed?: Page;
  pins?: [number, number];
};
type View = ReturnType<ReturnType<typeof createResponseView>>;
type Scale = NonNullable<ReturnType<typeof linkedScale>>;
type Sample = View["series"][number]["points"][number];
type Measurements = ReturnType<typeof measurementSeries>;
const num = (n: number, digits = 5) => Number(n.toPrecision(digits)).toString();
const patterns = ["none", "8 3", "2 3", "9 3 2 3"];
const left = 53,
  end = 18;
const color = (plot: Plot, id: string) => {
  const i = plotOutputs(plot).indexOf(id);
  return (
    plot.lineColors?.[id] ??
    `var(--response-default-${i}, ${RESPONSE_COLORS[i]})`
  );
};

function useSize() {
  const box = useRef<HTMLDivElement>(null);
  const [size, set] = useState({ width: 400, height: 110 });
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const { width, height } = contentRect;
      if (width && height) set({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { box, ...size };
}

function display(page: Page, id: string, axis: View["axis"]) {
  const preferred =
    axis &&
    preferredWorksheetUnit(
      axis,
      page.regions.find((r) => r.id === id)?.displayUnit,
    );
  const unit = preferred?.label ?? (axis ? unitLabel(axis) : "");
  const value = (n: number) =>
    preferred?.fromBase(axis?.absolute ? n + 273.15 : n) ?? n;
  return { unit, value };
}

function label(page: Page, id: string) {
  const p = project(page),
    s = p.statements.get(id);
  return s?.anonymous ? p.texts[id] : (s?.name ?? "Unavailable");
}

/** A band covers only adjacent failed samples, never a missing interval. */
function bands(points: readonly Sample[], x: (n: number) => number) {
  return points.flatMap((p, i) => {
    if (p.pass !== false || points[i - 1]?.pass === false) return [];
    let end = i;
    while (points[end + 1]?.pass === false) end++;
    const l = x(p.x),
      r = x(points[end].x);
    return [
      <rect
        key={i}
        data-failure-band=""
        x={l}
        width={Math.max(1, r - l)}
        y="0"
        height="100%"
        fill="var(--canvas-danger)"
        opacity=".12"
      />,
    ];
  });
}

function Panel({
  page,
  plot,
  view,
  ids,
  measurements,
  scale,
  index,
  compact,
  last,
  probe,
  selection,
  setSelection,
  pins,
  onValue,
  onRange,
}: Pick<Props, "page" | "plot" | "compact" | "onValue" | "onRange" | "pins"> & {
  view: View;
  ids: string[];
  measurements: Measurements;
  scale: Scale;
  last: boolean;
  index?: number;
  probe: ReturnType<typeof usePlotProbe>;
  selection: [number, number] | undefined;
  setSelection: (range?: [number, number]) => void;
}) {
  const { width, height, box } = useSize();
  const clip = useId();
  const projection = project(page);
  const q = responseQuantity(projection, plot.input)!;
  const input = worksheetInputUnit(projection.statements.get(plot.input), q);
  const { axis, series, overlays } = view;
  const { unit, value } = display(page, ids[0], axis);
  const right = width - end,
    bottom = height - (last ? 19 : 5),
    top = 5;
  const x = (base: number) =>
    left + scale.fraction(input.fromBase(base)) * (right - left);
  const visibleX = (base: number) => scale.contains(input.fromBase(base));
  const points = measurements?.points.filter((p) => visibleX(p.x)) ?? [];
  const current = ids.map((id) => {
    const res = responseQuantity(projection, id);
    return res && sameResponseUnits(axis, res)
      ? res.absolute
        ? res.value - 273.15
        : res.value
      : undefined;
  });
  const log = plot.view?.yScale === "log";
  const range = plot.view?.yRange;
  const values = [
    ...view.values,
    ...points.map((p) => p.y),
    ...(visibleX(q.value) ? current.filter((c) => c !== undefined) : []),
  ].map(value);
  const yAxis = range
    ? linkedScale(range[0], range[1], log)
    : autoScale(values, log);
  const y = (n: number) => bottom - yAxis!.fraction(value(n)) * (bottom - top);
  const inRange = (n: number) => yAxis?.contains(value(n));
  const clipped =
    values.some((n) => !yAxis?.contains(n)) ||
    !visibleX(q.value) ||
    points.length !== (measurements?.points.length ?? 0) ||
    overlays.some((l) => !visibleX(l.x));
  const path = (pts: readonly Sample[], field: "y" | "limit") =>
    responsePath(
      pts.map((p) => {
        const n = p[field];
        return n === undefined || !Number.isFinite(y(n)) ? { x: p.x } : p;
      }),
      field,
      x,
      y,
    );
  const active = series.filter((line) => line.context === page.active);
  const base = active[0]?.points ?? series[0]?.points;
  const guide = index === undefined ? q.value : base?.[index]?.x;
  const probeLine = (i: number) =>
    active.find((line) => line.index === i)?.points[index!];
  const lineColor = (i: number) => color(plot, ids[i]);
  const limits = new Set(
    series.flatMap((l) =>
      l.points.flatMap((p) => (p.limit === undefined ? [] : [p.limit])),
    ),
  );
  const trace = Boolean(onValue || onRange) && !compact;
  const pointer = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return (
      (((event.clientX - box.left) * width) / box.width - left) / (right - left)
    );
  };
  const focus = (event: PointerEvent<SVGSVGElement>) => {
    if (!base || compact) return;
    const t = pointer(event);
    probe.setHover(
      nearestPlotSample(base, t, (p) => scale.fraction(input.fromBase(p.x))),
    );
  };
  const asBase = (t: number) => input.toBase(scale.value(t));
  const gesture = useValueGesture<number, number>({
    preview: (start, t, target, final) => {
      if (onRange) {
        const low = Math.min(start, t),
          high = Math.max(start, t);
        if (final) {
          if ((high - low) * (right - left) > 4)
            onRange(asBase(low), asBase(high));
        } else setSelection([asBase(low), asBase(high)]);
      } else if (final) onValue?.(asBase(t), target);
    },
    finish: () => setSelection(),
    revert: () => {
      setSelection();
      probe.setHover(undefined);
    },
  });
  useLayoutEffect(
    () => gesture.cancel(),
    [page, plot.low, plot.high, !!onRange, !!onValue],
  );
  return (
    <div className="lp-panel" data-linked-panel={ids[0]}>
      <div className="lp-info">
        {ids.map((id, i) => {
          const n = index === undefined ? current[i] : probeLine(i)?.y;
          const text = label(page, id);
          return (
            <span key={id} title={text}>
              <i style={{ background: lineColor(i) }} />
              <span>{text}</span>
              <b>
                {!compact && (n !== undefined ? num(value(n)) : "—")} {unit}
              </b>
            </span>
          );
        })}
        {log && <small>log y</small>}
        {clipped && yAxis && (
          <small
            className="lp-warning"
            title="Some values are outside the visible range"
          >
            Off scale
          </small>
        )}
        {limits.size > 0 && (
          <small className="lp-limit">
            Limit
            {limits.size === 1 && " " + num(value([...limits][0])) + " " + unit}
          </small>
        )}
      </div>
      <div className="lp-chart" ref={box}>
        {!axis || !series.length || !yAxis ? (
          <small className="lp-empty">
            {log ? "No positive values for log scale" : "Response unavailable"}
          </small>
        ) : (
          <svg
            role="img"
            aria-label={
              ids.map((id) => label(page, id)).join(", ") + " response"
            }
            viewBox={`0 0 ${width} ${height}`}
            data-interactive={trace || undefined}
            onPointerDown={(e) => {
              if (!trace || e.shiftKey || !e.isPrimary) return;
              const t = pointer(e);
              if (t < 0 || t > 1 || !Number.isFinite(t)) return;
              if (gesture.startPointer(e, t)) focus(e);
            }}
            onPointerMove={(e) => {
              focus(e);
              if (gesture.pointer(e)) gesture.movePointer(e, pointer(e));
            }}
            onPointerUp={(e) => {
              if (gesture.pointer(e))
                gesture.finishPointer(e, pointer(e), true);
            }}
            onPointerCancel={gesture.cancel}
            onLostPointerCapture={gesture.cancel}
            onPointerLeave={() => probe.setHover(undefined)}
          >
            <defs>
              <clipPath id={clip}>
                <rect
                  x={left}
                  y={0}
                  width={Math.max(1, right - left)}
                  height={bottom + 4}
                />
              </clipPath>
            </defs>
            {yAxis
              .ticks(
                Math.max(3, Math.min(8, Math.floor((bottom - top) / 22) + 1)),
              )
              .map((v, i) => {
                const at = bottom - yAxis.fraction(v) * (bottom - top);
                return (
                  <g key={i}>
                    <path className="lp-grid" d={`M${left} ${at}H${right}`} />
                    <text
                      x={left - 7}
                      y={at}
                      dominantBaseline="central"
                      textAnchor="end"
                    >
                      {num(v, 4)}
                    </text>
                  </g>
                );
              })}
            {scale
              .ticks(
                Math.max(3, Math.min(10, Math.floor((right - left) / 64) + 1)),
              )
              .map((v, i) => {
                const at = left + scale.fraction(v) * (right - left);
                return (
                  <g key={i}>
                    <path className="lp-grid" d={`M${at} ${top}V${bottom}`} />
                    {last && (
                      <text x={at} y={bottom + 15} textAnchor="middle">
                        {num(v, 4)}
                      </text>
                    )}
                  </g>
                );
              })}
            <g clipPath={`url(#${clip})`}>
              {active.map((l) => (
                <g key={l.index}>{bands(l.points, x)}</g>
              ))}
              {series.map((l) => {
                const original =
                  series.length > ids.length && l.context === "original";
                return (
                  <g key={l.context + l.index}>
                    <path
                      fill="none"
                      data-linked-curve={ids[l.index]}
                      d={path(l.points, "y")}
                      stroke={lineColor(l.index)}
                      strokeDasharray={original ? "4 4" : patterns[l.index]}
                      opacity={original ? 0.65 : 1}
                      strokeWidth={original ? 1.6 : 2.2}
                    />
                    <path
                      fill="none"
                      d={path(l.points, "limit")}
                      stroke="var(--canvas-danger)"
                      strokeWidth="1.2"
                      strokeDasharray="4 3"
                    />
                  </g>
                );
              })}
              {overlays.map((l) => (
                <g key={l.id} stroke="var(--proposed-ink)" fill="none">
                  {l.changedLimit && (
                    <path d={path(l.points, "limit")} strokeDasharray="2 3" />
                  )}
                  <path
                    data-proposed-curve={l.id}
                    strokeWidth="2.2"
                    d={path(l.points, "y")}
                    strokeDasharray="7 4"
                  />
                  {l.y !== undefined && visibleX(l.x) && inRange(l.y) && (
                    <circle
                      data-proposed-point={l.id}
                      cx={x(l.x)}
                      cy={y(l.y)}
                      r={4}
                      strokeWidth={2}
                      fill="var(--canvas-surface)"
                    />
                  )}
                </g>
              ))}
              {points.map(
                (p) =>
                  inRange(p.y) && (
                    <circle
                      key={p.row}
                      data-measurement-row={p.row}
                      cx={x(p.x)}
                      cy={y(p.y)}
                      r={3.25}
                      fill="var(--canvas-success)"
                      stroke="var(--canvas-surface)"
                    >
                      <title>
                        Row {p.row} · {input.format(p.x)} · {num(value(p.y), 6)}{" "}
                        {unit}
                      </title>
                    </circle>
                  ),
              )}
              {visibleX(q.value) &&
                current.map(
                  (n, i) =>
                    n !== undefined &&
                    inRange(n) && (
                      <circle
                        key={i}
                        data-linked-point={ids[i]}
                        cx={x(q.value)}
                        cy={y(n)}
                        r={4}
                        stroke="var(--canvas-surface)"
                        strokeWidth={1.5}
                        fill={lineColor(i)}
                      />
                    ),
                )}
              {guide !== undefined && visibleX(guide) && (
                <line
                  data-linked-probe={index}
                  x1={x(guide)}
                  x2={x(guide)}
                  y1={0}
                  y2={bottom + 3}
                  stroke="var(--canvas-text)"
                  opacity={index === undefined ? 0.4 : 0.8}
                  strokeDasharray="3 3"
                />
              )}
              {index !== undefined &&
                series.map((l) => {
                  const p = l.points[index];
                  return (
                    p?.y !== undefined &&
                    inRange(p.y) && (
                      <circle
                        key={l.context + l.index}
                        cx={x(p.x)}
                        cy={y(p.y)}
                        r={3.5}
                        strokeWidth={2}
                        stroke={lineColor(l.index)}
                        fill="var(--canvas-surface)"
                      />
                    )
                  );
                })}
              {pins?.map((k, i) => {
                const pt = base?.[k];
                if (!pt) return null;
                const px = x(pt.x);
                return (
                  <g data-plot-pin={i ? "B" : "A"} key={i} pointerEvents="none">
                    <line
                      x1={px}
                      x2={px}
                      y1={top}
                      y2={bottom}
                      stroke="var(--canvas-text)"
                      opacity=".8"
                    />
                    <text
                      x={px + (px > right - 20 ? -12 : 5)}
                      y={top + 12}
                      fontWeight={700}
                    >
                      {i ? "B" : "A"}
                    </text>
                    {active.map((l) => {
                      const n = l.points[k]?.y;
                      return n !== undefined && inRange(n) ? (
                        <circle
                          key={l.index}
                          cx={px}
                          cy={y(n)}
                          r={4}
                          fill={lineColor(l.index)}
                          stroke="var(--canvas-surface)"
                          strokeWidth={1.5}
                        />
                      ) : null;
                    })}
                  </g>
                );
              })}
              {selection && (
                <rect
                  x={x(selection[0])}
                  width={x(selection[1]) - x(selection[0])}
                  y={0}
                  height={bottom}
                  fill="var(--canvas-accent)"
                  opacity={0.25}
                />
              )}
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}

/** Linked panels share the sample index and the displayed horizontal scale.
 * A drag belongs to one panel, even when it crosses another panel on screen. */
export function LinkedPlot({
  page,
  plot,
  contexts,
  compact,
  proposed,
  pins,
  onRange,
  onValue,
}: Props) {
  const projection = project(page),
    q = responseQuantity(projection, plot.input);
  const input =
    q && worksheetInputUnit(projection.statements.get(plot.input), q);
  const caption = useContext(ProposedCaption);
  const outputs = plotOutputs(plot);
  const stacked = plot.view?.layout === "stacked";
  const rows = stacked ? outputs.map((id) => [id]) : [outputs];
  const readers = useMemo(
    () => Array.from({ length: rows.length }, createResponseView),
    [rows.length],
  );
  const views = rows.map((ids, i) => {
    const panel = stacked
      ? { ...plot, output: ids[0], extraOutputs: undefined }
      : plot;
    return readers[i](page, panel, contexts, proposed, panel);
  });
  const [selection, setSelection] = useState<[number, number]>();
  const measurements = measurementSeries(page, plot);
  const samples = views.find((v) => v.series.length)?.series[0]?.points;
  const probe = usePlotProbe(samples?.length ?? 0);
  const sample = probe.index === undefined ? undefined : samples?.[probe.index];
  const scale =
    input &&
    linkedScale(
      input.fromBase(plot.low),
      input.fromBase(plot.high),
      plot.view?.xScale === "log",
    );
  if (!q || !input || !scale)
    return (
      <div className="lp-empty">Check the input and horizontal limits.</div>
    );
  const readings =
    probe.index === undefined
      ? []
      : views.flatMap(({ series, overlays, axis }, i) => {
          const { unit, value } = display(page, rows[i][0], axis);
          return [...series, ...overlays].map((line) => {
            const y = line.points[probe.index!]?.y;
            const context = page.contexts.find(
              (c) => c.id === line.context,
            )?.label;
            const prefix =
              "changedLimit" in line
                ? caption + " "
                : contexts.length > 1
                  ? context + " "
                  : "";
            return {
              label: prefix + label(page, rows[i][line.index]),
              value:
                y === undefined ? "Unavailable" : num(value(y), 6) + " " + unit,
            };
          });
        });
  const hasOverlay = views.some((v) => v.overlays.length > 0);
  const measurementLabel =
    measurements &&
    [
      measurements.error || measurements.label,
      measurements.invalid && `${measurements.invalid} skipped`,
      measurements.thinned && `${measurements.thinned} thinned`,
    ]
      .filter(Boolean)
      .join(" · ");
  const inputName = label(page, plot.input);
  return (
    <div
      className="linked-plot"
      data-compact={compact || undefined}
      data-canvas-controls=""
    >
      <div
        className="lp-panels"
        style={{ gridTemplateRows: `repeat(${rows.length},minmax(72px,1fr))` }}
      >
        {views.map((view, i) => (
          <Panel
            key={rows[i][0]}
            page={page}
            plot={plot}
            view={view}
            ids={rows[i]}
            measurements={i === 0 ? measurements : undefined}
            scale={scale}
            last={i === rows.length - 1}
            compact={compact}
            index={probe.index}
            probe={probe}
            selection={selection}
            setSelection={setSelection}
            pins={pins}
            onValue={onValue}
            onRange={onRange}
          />
        ))}
      </div>
      <div className="lp-key">
        {!compact && (
          <PlotProbeReadout
            probe={probe}
            input={
              sample
                ? { label: inputName, value: input.format(sample.x) }
                : undefined
            }
            outputs={readings}
          />
        )}
        <b className="lp-x">
          {inputName} {input.format(sample?.x ?? q.value)}
          {scale.log ? " · log x" : ""}
        </b>
        {contexts.length > 1 && <span className="lp-original">Original</span>}
        {hasOverlay && <span className="lp-proposed">{caption}</span>}
        {measurementLabel && (
          <span
            className={measurements?.error ? "lp-warning" : "lp-data"}
            title={measurementLabel}
          >
            {measurementLabel}
          </span>
        )}
      </div>
    </div>
  );
}
