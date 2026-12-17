import { useMemo, useState } from "react";
import {
  evaluateCrossoverSweep,
  type CrossoverSpec,
} from "../architectureTrade";
import { project, type Page } from "../document";
import { responseQuantity } from "../responsePlot";

const SERIES_COLORS = [
  "#38bdf8", // Aurora Cyan
  "#34d399", // Emerald
  "#fbbf24", // Amber
  "#a78bfa", // Violet
  "#fb7185", // Rose
  "#2dd4bf", // Teal
  "#f97316", // Orange
  "#e879f9", // Fuchsia
];

const fmtShort = (n: number) =>
  Math.abs(n) >= 100
    ? n.toFixed(0)
    : Math.abs(n) >= 10
      ? n.toFixed(1)
      : Number(n.toPrecision(3)).toString();

type Props = {
  page: Page;
  spec: CrossoverSpec;
  onUpdateSpec?: (next: CrossoverSpec) => void;
};

/** Multi-Architecture Overlay & Regime Crossover Plot rendered natively on the canvas.
 * Sweeps a shared mission variable across 2..8 architectures (saved problems,
 * polymorphic subsystem variants, or CSV catalog rows) with full closed-loop sizing,
 * auto-pinning exact crossover intersections and offering live crosshair scrubbing. */
export function CanvasCrossoverCard({ page, spec, onUpdateSpec }: Props) {
  const [hoverIdx, setHoverIdx] = useState<number>();
  const [hidden, setHidden] = useState<Record<string, boolean>>({});

  const evaluation = useMemo(() => {
    try {
      return { data: evaluateCrossoverSweep(page, spec), error: "" };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, spec]);

  // Available numeric worksheet inputs for live sweep-axis switching
  const sweepCandidates = useMemo(() => {
    const p = project(page);
    const list: { id: string; name: string; value: number }[] = [];
    for (const r of page.regions) {
      if (r.liveView || r.data) continue;
      const st = p.statements.get(r.id);
      if (!st || Object.keys(p.bindings[r.id] ?? {}).length > 0) continue;
      const q = responseQuantity(p, r.id);
      if (q && Number.isFinite(q.value))
        list.push({ id: r.id, name: st.name, value: q.value });
    }
    return list;
  }, [page]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "Crossover sweep unavailable."}
      </div>
    );
  }

  const data = evaluation.data;
  const visibleSeries = data.series.filter((s) => !hidden[s.id]);
  const allY: number[] = [];
  for (const s of visibleSeries) {
    for (const pt of s.points) {
      if (pt.yDisplay !== null && Number.isFinite(pt.yDisplay))
        allY.push(pt.yDisplay);
    }
  }
  if (data.goalTarget !== undefined && Number.isFinite(data.goalTarget))
    allY.push(data.goalTarget);

  const rawMinY = allY.length ? Math.min(...allY) : 0;
  const rawMaxY = allY.length ? Math.max(...allY) : 1;
  const padY = Math.max((rawMaxY - rawMinY) * 0.12, 0.25);
  const minY = rawMinY - padY;
  const maxY = rawMaxY + padY;
  const minX = data.lowDisplay;
  const maxX = data.highDisplay;

  const W = 540;
  const H = 228;
  const pad = { l: 48, r: 18, t: 16, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const sx = (x: number) => pad.l + ((x - minX) / (maxX - minX || 1)) * plotW;
  const sy = (y: number) =>
    pad.t + (1 - (y - minY) / (maxY - minY || 1)) * plotH;

  const steps = data.series[0]?.points.length ?? 0;
  const visibleCrossovers = data.crossovers.filter(
    (c) => !hidden[c.risingId] && !hidden[c.fallingId],
  );

  const hoveredX =
    hoverIdx !== undefined && steps > 0
      ? data.series[0].points[Math.min(steps - 1, Math.max(0, hoverIdx))]
          ?.xDisplay
      : undefined;

  return (
    <div
      className="cs-crossover"
      role="region"
      aria-label={`Multi-architecture crossover sweep of ${data.metricName} vs ${data.sweepName}`}
      data-crossover-card=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="cs-crossover-head">
        <div className="cs-crossover-meta">
          <b>{data.metricName}</b>
          <span>vs</span>
          {onUpdateSpec && sweepCandidates.length > 1 ? (
            <select
              className="cs-crossover-select"
              aria-label="Crossover sweep axis"
              value={spec.sweepId}
              onChange={(e) => {
                const picked = sweepCandidates.find(
                  (c) => c.id === e.target.value,
                );
                if (!picked) return;
                const base = Math.abs(picked.value) || 1;
                const low =
                  picked.value > 0 ? picked.value * 0.4 : picked.value - base;
                const high =
                  picked.value > 0 ? picked.value * 3.0 : picked.value + base;
                onUpdateSpec({ ...spec, sweepId: picked.id, low, high });
              }}
            >
              {sweepCandidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <b>{data.sweepName}</b>
          )}
          {data.sweepUnit && <small>({data.sweepUnit})</small>}
        </div>
        <div className="cs-crossover-badges">
          {data.closedLoop && (
            <span
              className="cs-loop-badge"
              title="Every point converged via active closed-loop sizing"
            >
              ⟲ Closed loop
            </span>
          )}
          {visibleCrossovers.length > 0 && (
            <span className="cs-cross-count">
              ◆ {visibleCrossovers.length}{" "}
              {visibleCrossovers.length === 1 ? "crossover" : "crossovers"}
            </span>
          )}
        </div>
      </div>

      <div className="cs-crossover-legend">
        {data.series.map((s, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          const isHidden = !!hidden[s.id];
          const hoverPt =
            hoverIdx !== undefined ? s.points[hoverIdx] : s.points.at(-1);
          return (
            <button
              key={s.id}
              type="button"
              className="cs-crossover-chip"
              aria-pressed={!isHidden}
              style={{ "--series-color": color } as React.CSSProperties}
              onClick={() =>
                setHidden((prev) => ({ ...prev, [s.id]: !prev[s.id] }))
              }
            >
              <i />
              <span>{s.label}</span>
              {hoverPt?.yDisplay !== null &&
                hoverPt?.yDisplay !== undefined && (
                  <b>
                    {fmtShort(hoverPt.yDisplay)}
                    {data.metricUnit ? ` ${data.metricUnit}` : ""}
                  </b>
                )}
              {hoverPt?.diverged && <b className="is-div">Snowball</b>}
            </button>
          );
        })}
      </div>

      <div className="cs-crossover-plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="cs-crossover-svg"
          onPointerMove={(e) => {
            if (steps < 2) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W - pad.l;
            const frac = Math.max(0, Math.min(1, relX / plotW));
            setHoverIdx(Math.round(frac * (steps - 1)));
          }}
          onPointerLeave={() => setHoverIdx(undefined)}
        >
          {/* Subtle grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = pad.t + f * plotH;
            const val = maxY - f * (maxY - minY);
            return (
              <g key={"gy" + f}>
                <line
                  x1={pad.l}
                  y1={y}
                  x2={W - pad.r}
                  y2={y}
                  stroke="var(--canvas-border)"
                  strokeOpacity="0.45"
                  strokeDasharray="2 3"
                />
                <text
                  x={pad.l - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="cs-crossover-tick"
                >
                  {fmtShort(val)}
                </text>
              </g>
            );
          })}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const x = pad.l + f * plotW;
            const val = minX + f * (maxX - minX);
            return (
              <text
                key={"gx" + f}
                x={x}
                y={H - 8}
                textAnchor="middle"
                className="cs-crossover-tick"
              >
                {fmtShort(val)}
                {f === 1 && data.sweepUnit ? ` ${data.sweepUnit}` : ""}
              </text>
            );
          })}

          {/* Goal target threshold line */}
          {data.goalTarget !== undefined &&
            data.goalTarget >= minY &&
            data.goalTarget <= maxY && (
              <g>
                <line
                  x1={pad.l}
                  y1={sy(data.goalTarget)}
                  x2={W - pad.r}
                  y2={sy(data.goalTarget)}
                  stroke="var(--canvas-success)"
                  strokeWidth="1.4"
                  strokeDasharray="5 4"
                  opacity="0.85"
                />
                <text
                  x={W - pad.r - 4}
                  y={sy(data.goalTarget) - 5}
                  textAnchor="end"
                  className="cs-crossover-goal"
                >
                  Target {fmtShort(data.goalTarget)}
                  {data.metricUnit ? ` ${data.metricUnit}` : ""}
                </text>
              </g>
            )}

          {/* Architecture curves */}
          {data.series.map((s, idx) => {
            if (hidden[s.id]) return null;
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            let d = "";
            let open = false;
            for (const pt of s.points) {
              if (pt.yDisplay === null) {
                open = false;
                continue;
              }
              d += `${open ? "L" : "M"}${sx(pt.xDisplay).toFixed(1)},${sy(pt.yDisplay).toFixed(1)} `;
              open = true;
            }
            return (
              <g key={s.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {hoverIdx !== undefined &&
                  s.points[hoverIdx]?.yDisplay !== null &&
                  s.points[hoverIdx]?.yDisplay !== undefined && (
                    <circle
                      cx={sx(s.points[hoverIdx].xDisplay)}
                      cy={sy(s.points[hoverIdx].yDisplay!)}
                      r="4.2"
                      fill={color}
                      stroke="var(--canvas-bg)"
                      strokeWidth="1.5"
                    />
                  )}
              </g>
            );
          })}

          {/* Hover vertical crosshair */}
          {hoveredX !== undefined && (
            <g>
              <line
                x1={sx(hoveredX)}
                y1={pad.t}
                x2={sx(hoveredX)}
                y2={H - pad.b}
                stroke="var(--canvas-text)"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.5"
              />
              <text
                x={Math.min(W - 44, Math.max(pad.l + 24, sx(hoveredX)))}
                y={pad.t + 11}
                textAnchor="middle"
                className="cs-crossover-probe"
              >
                {fmtShort(hoveredX)}
                {data.sweepUnit ? ` ${data.sweepUnit}` : ""}
              </text>
            </g>
          )}

          {/* Exact Crossover Callout Pins */}
          {visibleCrossovers.slice(0, 6).map((c, i) => {
            const cx = sx(c.xDisplay);
            const cy = sy(c.yDisplay);
            return (
              <g key={"x" + i} className="cs-crossover-pin">
                <path
                  d={`M ${cx} ${cy - 6} L ${cx + 6} ${cy} L ${cx} ${cy + 6} L ${cx - 6} ${cy} Z`}
                  fill="var(--canvas-warning)"
                  stroke="var(--canvas-bg)"
                  strokeWidth="1.5"
                />
                <text
                  x={cx}
                  y={cy - 10}
                  textAnchor="middle"
                  className="cs-crossover-pin-label"
                >
                  {fmtShort(c.xDisplay)}
                  {data.sweepUnit ? ` ${data.sweepUnit}` : ""}
                </text>
                <title>{c.summary}</title>
              </g>
            );
          })}
        </svg>
      </div>

      {visibleCrossovers.length > 0 && (
        <div className="cs-crossover-callouts">
          {visibleCrossovers.slice(0, 3).map((c, i) => (
            <span key={i} className="cs-crossover-pill">
              ◆ {c.summary}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
