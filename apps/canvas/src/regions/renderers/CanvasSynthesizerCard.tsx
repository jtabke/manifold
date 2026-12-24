import { useContext, useMemo, useState } from "react";
import { Shield, Zap } from "lucide-react";
import type { Page } from "../document";
import {
  evaluateCatalogSynthesizer,
  type CatalogSynthesizerSpec,
  type SynthesizedBomRow,
} from "../catalogSynthesizer";
import { formatCompactNumber } from "../solverMath";
import { SearchActions } from "./CanvasSearch";

type Props = {
  page: Page;
  spec: CatalogSynthesizerSpec;
  onChangeSpec?: (next: CatalogSynthesizerSpec) => void;
};

export function CanvasSynthesizerCard({ page, spec, onChangeSpec }: Props) {
  const actions = useContext(SearchActions);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<"all" | "pareto" | "feasible">(
    "all",
  );
  const [committedId, setCommittedId] = useState<string | null>(null);

  const evaluation = useMemo(() => {
    try {
      return {
        data: evaluateCatalogSynthesizer(page, spec),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, spec]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "BOM Synthesizer unavailable."}
      </div>
    );
  }

  const data = evaluation.data;
  const visibleRows = data.rows.filter((r) =>
    filterMode === "pareto"
      ? r.pareto
      : filterMode === "feasible"
        ? r.pass
        : true,
  );

  // Pareto scatter plot geometry
  const W = 540;
  const H = 148;
  const padL = 52;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xs = data.rows.map((r) => r.secondaryDisplay);
  const ys = data.rows.map((r) => r.objectiveDisplay);
  const xMinRaw = xs.length ? Math.min(...xs) : 0;
  const xMaxRaw = xs.length ? Math.max(...xs) : 1;
  const yMinRaw = ys.length ? Math.min(...ys) : 0;
  const yMaxRaw = ys.length ? Math.max(...ys) : 1;
  const xSpan = Math.max(1e-6, xMaxRaw - xMinRaw);
  const ySpan = Math.max(1e-6, yMaxRaw - yMinRaw);
  const xLo = xMinRaw - xSpan * 0.1;
  const xHi = xMaxRaw + xSpan * 0.1;
  const yLo = yMinRaw - ySpan * 0.12;
  const yHi = yMaxRaw + ySpan * 0.12;

  const sx = (v: number) => padL + ((v - xLo) / (xHi - xLo)) * plotW;
  const sy = (v: number) => padT + (1 - (v - yLo) / (yHi - yLo)) * plotH;

  const paretoPts = data.rows
    .filter((r) => r.pareto)
    .sort((a, b) => a.secondaryDisplay - b.secondaryDisplay);
  const paretoPath = paretoPts
    .map(
      (r, i) =>
        `${i === 0 ? "M" : "L"}${sx(r.secondaryDisplay).toFixed(1)},${sy(r.objectiveDisplay).toFixed(1)}`,
    )
    .join(" ");

  const hoveredRow = hoverId
    ? (data.rows.find((r) => r.id === hoverId) ?? null)
    : null;

  const previewRow = (row: SynthesizedBomRow) => {
    actions?.broadcastTrial?.({
      source: `BOM Synthesizer (${row.label})`,
      inputs: row.inputs,
    });
  };

  const commitRow = (row: SynthesizedBomRow) => {
    if (!actions?.commitInputs) return;
    actions.commitInputs(row.inputs, `Apply BOM: ${row.label}`);
    setCommittedId(row.id);
    setTimeout(() => setCommittedId(null), 1200);
  };

  return (
    <div
      className="cs-synth"
      role="region"
      aria-label="Discrete catalog and continuous sizing BOM synthesizer"
      data-synthesizer-card=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="cs-mission-head">
        <div className="cs-mission-status">
          <span
            className="cs-mission-badge"
            data-pass={data.feasibleCount > 0 ? "true" : "false"}
          >
            {data.feasibleCount > 0
              ? `✓ ${data.feasibleCount}/${data.totalCombos} Buildable`
              : `✗ 0/${data.totalCombos} Feasible`}
          </span>
          <span className="cs-mission-kpi">
            Pareto <b>{data.paretoCount}</b>
          </span>
          {data.unifiedGates &&
            (data.unifiedGates.geometry > 0 ||
              data.unifiedGates.transient > 0) && (
              <span
                className="cs-live-trial-pill"
                data-unified-gates=""
                title={`Enforcing ${data.unifiedGates.worksheet} worksheet + ${data.unifiedGates.geometry} 2D clearance + ${data.unifiedGates.transient} transient ODE gates per BOM`}
              >
                <Shield size={11} />{" "}
                {[
                  data.unifiedGates.geometry > 0
                    ? `${data.unifiedGates.geometry} 2D`
                    : "",
                  data.unifiedGates.transient > 0
                    ? `${data.unifiedGates.transient} ODE`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" + ")}
              </span>
            )}
          {data.best && (
            <span className="cs-mission-kpi">
              Best <b>{data.best.label}</b> (
              {formatCompactNumber(data.best.objectiveDisplay)}{" "}
              {data.objectiveUnit})
            </span>
          )}
        </div>
        <div className="cs-mission-store" role="group" aria-label="BOM filters">
          <div className="cs-seg-track">
            {(["all", "pareto", "feasible"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="cs-matrix-filter"
                aria-pressed={filterMode === m}
                onClick={() => setFilterMode(m)}
              >
                {m === "all"
                  ? `All (${data.rows.length})`
                  : m === "pareto"
                    ? `Pareto (${data.paretoCount})`
                    : `Pass (${data.feasibleCount})`}
              </button>
            ))}
          </div>
          {onChangeSpec && (
            <button
              type="button"
              className="cs-matrix-filter"
              aria-pressed={spec.optimizeContinuous !== false}
              title="Toggle per-BOM continuous sizing optimization"
              onClick={() =>
                onChangeSpec({
                  ...spec,
                  optimizeContinuous: spec.optimizeContinuous === false,
                })
              }
            >
              {spec.optimizeContinuous !== false ? (
                <>
                  <Zap size={11} /> Auto-Size
                </>
              ) : (
                "Fixed Size"
              )}
            </button>
          )}
        </div>
      </div>

      {/* Pareto Frontier Scatter Plot */}
      <div className="cs-mission-chart-wrap">
        <div className="cs-mission-legend">
          <span className="cs-synth-leg-item" style={{ color: "#34d399" }}>
            ● Pareto Frontier
          </span>
          <span className="cs-synth-leg-item" style={{ color: "#38bdf8" }}>
            ● Feasible BOM
          </span>
          <span className="cs-synth-leg-item" style={{ color: "#fb7185" }}>
            ✕ Infeasible
          </span>
          {hoveredRow && (
            <span className="cs-mission-readout">
              <b>{hoveredRow.label}</b> · {data.objectiveName}{" "}
              {formatCompactNumber(hoveredRow.objectiveDisplay)}{" "}
              {data.objectiveUnit} · {data.secondaryName}{" "}
              {formatCompactNumber(hoveredRow.secondaryDisplay)}{" "}
              {data.secondaryUnit}
            </span>
          )}
        </div>
        <svg
          className="cs-mission-svg"
          viewBox={`0 0 ${W} ${H}`}
          aria-label={`BOM Pareto frontier (${data.objectiveName} vs ${data.secondaryName})`}
        >
          {/* Plot frame */}
          <rect
            x={padL}
            y={padT}
            width={plotW}
            height={plotH}
            fill="rgba(7, 10, 16, 0.55)"
            stroke="rgba(148, 163, 184, 0.14)"
            rx="4"
          />
          {/* Ultra-faint instrument gridlines */}
          {[0.25, 0.5, 0.75].map((f) => (
            <g key={f}>
              <line
                x1={padL}
                y1={padT + plotH * f}
                x2={padL + plotW}
                y2={padT + plotH * f}
                stroke="rgba(148, 163, 184, 0.06)"
                strokeWidth="1"
              />
              <line
                x1={padL + plotW * f}
                y1={padT}
                x2={padL + plotW * f}
                y2={padT + plotH}
                stroke="rgba(148, 163, 184, 0.06)"
                strokeWidth="1"
              />
            </g>
          ))}

          {/* Pareto Frontier Line */}
          {paretoPts.length >= 2 && (
            <path
              d={paretoPath}
              fill="none"
              stroke="#34d399"
              strokeWidth="1.8"
              strokeDasharray="5 3"
              opacity="0.85"
            />
          )}

          {/* BOM Points */}
          {data.rows.map((r) => {
            const cx = sx(r.secondaryDisplay);
            const cy = sy(r.objectiveDisplay);
            const isHover = hoverId === r.id;
            const color = !r.pass
              ? "#fb7185"
              : r.pareto
                ? "#34d399"
                : "#38bdf8";
            return (
              <g
                key={r.id}
                className="cs-synth-pt"
                data-bom-point={r.id}
                data-pareto={r.pareto ? "true" : undefined}
                onMouseEnter={() => setHoverId(r.id)}
                onMouseLeave={() => setHoverId(null)}
                onClick={() => previewRow(r)}
              >
                {r.pass ? (
                  <>
                    {(r.pareto || isHover) && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isHover ? 11 : 8.5}
                        fill={color}
                        opacity={isHover ? 0.24 : 0.16}
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHover ? 5.8 : r.pareto ? 4.6 : 3.4}
                      fill={color}
                      stroke={isHover ? "#f8fafc" : "rgba(11, 14, 19, 0.9)"}
                      strokeWidth={isHover ? 1.8 : 1.2}
                    />
                  </>
                ) : (
                  <g stroke={color} strokeWidth={isHover ? 2 : 1.5}>
                    <line
                      x1={cx - 3.5}
                      y1={cy - 3.5}
                      x2={cx + 3.5}
                      y2={cy + 3.5}
                    />
                    <line
                      x1={cx + 3.5}
                      y1={cy - 3.5}
                      x2={cx - 3.5}
                      y2={cy + 3.5}
                    />
                  </g>
                )}
                <title>
                  {r.label}: {data.objectiveName} ={" "}
                  {formatCompactNumber(r.objectiveDisplay)} {data.objectiveUnit}{" "}
                  | {data.secondaryName} ={" "}
                  {formatCompactNumber(r.secondaryDisplay)} {data.secondaryUnit}{" "}
                  (Click to preview)
                </title>
              </g>
            );
          })}

          {/* Axis Labels */}
          <text
            x={padL + plotW / 2}
            y={H - 5}
            textAnchor="middle"
            className="cs-mission-axis-lbl"
          >
            {data.secondaryName}
            {data.secondaryUnit ? ` (${data.secondaryUnit})` : ""} →{" "}
            {data.secondaryMode === "min" ? "lower better" : "higher better"}
          </text>
          <text
            x={padL - 6}
            y={padT + 8}
            textAnchor="end"
            className="cs-mission-axis-lbl"
          >
            {formatCompactNumber(yHi)}
          </text>
          <text
            x={padL - 6}
            y={padT + plotH}
            textAnchor="end"
            className="cs-mission-axis-lbl"
          >
            {formatCompactNumber(yLo)}
          </text>
          <text
            x={padL + 2}
            y={padT + 10}
            className="cs-mission-axis-lbl"
            fill="#94a3b8"
          >
            {data.objectiveName}
            {data.objectiveUnit ? ` (${data.objectiveUnit})` : ""} (
            {data.objectiveMode})
          </text>
        </svg>
      </div>

      {/* Ranked Buildable BOM Table */}
      <div className="cs-synth-table-wrap">
        <table className="cs-synth-table">
          <thead>
            <tr>
              <th>#</th>
              <th>OTS BOM</th>
              <th>
                {data.objectiveName}
                {data.objectiveUnit ? ` (${data.objectiveUnit})` : ""}
              </th>
              <th>
                {data.secondaryName}
                {data.secondaryUnit ? ` (${data.secondaryUnit})` : ""}
              </th>
              <th>Opt. Size</th>
              <th>Apply</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.slice(0, 8).map((row) => (
              <tr
                key={row.id}
                data-bom-row={row.id}
                data-pass={row.pass ? "true" : "false"}
                data-pareto={row.pareto ? "true" : undefined}
                data-out-of-regime={row.outOfRegime ? "true" : undefined}
                data-hover={hoverId === row.id ? "true" : undefined}
                onMouseEnter={() => setHoverId(row.id)}
                onMouseLeave={() => setHoverId(null)}
              >
                <td className="cs-synth-rank">
                  {row.pareto ? "★" : ""}
                  {row.rank}
                </td>
                <td
                  className="cs-synth-name"
                  title={
                    row.outOfRegime
                      ? `${row.label} — Out of model regime: ${row.outOfRegime}`
                      : row.label
                  }
                >
                  <span
                    className="cs-synth-dot"
                    data-pass={row.pass ? "true" : "false"}
                    data-pareto={row.pareto ? "true" : undefined}
                  />
                  {row.label}
                  {row.outOfRegime ? " (regime)" : ""}
                </td>
                <td className="cs-synth-num">
                  {formatCompactNumber(row.objectiveDisplay)}
                </td>
                <td className="cs-synth-num">
                  {formatCompactNumber(row.secondaryDisplay)}
                </td>
                <td className="cs-synth-cont">
                  {row.continuousSummary.length
                    ? row.continuousSummary
                        .map(
                          (c) =>
                            `${c.name}=${formatCompactNumber(c.displayValue)}${c.unit ? c.unit : ""}`,
                        )
                        .join(", ")
                    : "—"}
                </td>
                <td className="cs-synth-acts">
                  {actions?.broadcastTrial && (
                    <button
                      type="button"
                      className="cs-synth-btn"
                      data-bom-preview={row.id}
                      onClick={() => previewRow(row)}
                    >
                      Preview
                    </button>
                  )}
                  {actions?.commitInputs && (
                    <button
                      type="button"
                      className="cs-synth-btn cs-synth-btn-commit"
                      data-bom-commit={row.id}
                      onClick={() => commitRow(row)}
                    >
                      {committedId === row.id ? "✓" : "Commit"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
