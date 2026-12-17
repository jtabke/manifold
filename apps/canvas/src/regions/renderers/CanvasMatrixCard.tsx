import { useMemo, useState } from "react";
import {
  buildDefaultCrossoverSpec,
  evaluateArchitectureMatrix,
  type ArchitectureMatrixRow,
  type ArchitectureMatrixSpec,
  type CrossoverSpec,
} from "../architectureTrade";
import type { Page } from "../document";

const fmtScore = (n: number) =>
  Math.abs(n) >= 100
    ? n.toFixed(1)
    : Math.abs(n) >= 10
      ? n.toFixed(2)
      : Number(n.toPrecision(3)).toString();

type Props = {
  page: Page;
  spec: ArchitectureMatrixSpec;
  onOverlayRows?: (crossover: CrossoverSpec) => void;
};

/** Live Executive Architecture Decision Matrix rendered directly on the canvas.
 * Evaluates all saved studies, polymorphic subsystem variants, and CSV hardware
 * catalogs simultaneously using the compiled Float64 closed-loop kernel, letting
 * engineers compare regimes, mass sparkbars, and send checked rows straight to a
 * live Crossover Plot in one click. */
export function CanvasMatrixCard({ page, spec, onOverlayRows }: Props) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<"all" | "pass" | "variant" | "catalog">(
    "all",
  );

  const evaluation = useMemo(() => {
    try {
      return { data: evaluateArchitectureMatrix(page, spec), error: "" };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, spec]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "Architecture matrix unavailable."}
      </div>
    );
  }

  const data = evaluation.data;
  const rows = data.rows.filter((r) => {
    if (filter === "pass") return r.pass === true;
    if (filter === "variant") return r.sourceKind === "variant";
    if (filter === "catalog") return r.sourceKind === "catalog";
    return true;
  });

  const selectedRows = data.rows.filter((r) => checked[r.id]);
  const passingCount = data.rows.filter((r) => r.pass === true).length;

  const triggerOverlay = () => {
    if (!onOverlayRows || selectedRows.length < 2) return;
    const base = buildDefaultCrossoverSpec(page);
    if (!base) return;
    onOverlayRows({
      ...base,
      metricId: data.metricId,
      higherIsBetter: data.higherIsBetter,
      ...(data.goalTarget !== undefined ? { goalTarget: data.goalTarget } : {}),
      series: selectedRows.slice(0, 6).map((r) => r.seriesSpec),
    });
  };

  const toggle = (row: ArchitectureMatrixRow) =>
    setChecked((prev) => ({ ...prev, [row.id]: !prev[row.id] }));

  return (
    <div
      className="cs-matrix"
      role="region"
      aria-label={`Architecture decision matrix for ${data.metricName}`}
      data-matrix-card=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="cs-matrix-head">
        <div className="cs-matrix-stats">
          <b>{data.rows.length} architectures</b>
          <span className="cs-matrix-pass-pill">
            {passingCount} pass all stress
          </span>
          {data.closedLoop && (
            <span className="cs-loop-badge">⟲ Closed loop</span>
          )}
        </div>
        <div className="cs-matrix-controls">
          {(["all", "pass", "variant", "catalog"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className="cs-matrix-filter"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f === "all"
                ? "All"
                : f === "pass"
                  ? "Passing"
                  : f === "variant"
                    ? "Variants"
                    : "Catalog"}
            </button>
          ))}
          {onOverlayRows && (
            <button
              type="button"
              className="cs-matrix-overlay-btn"
              disabled={selectedRows.length < 2}
              title="Check 2–6 rows to spawn a live multi-architecture crossover curve"
              onClick={triggerOverlay}
            >
              Overlay ({selectedRows.length})
            </button>
          )}
        </div>
      </div>

      <div className="cs-matrix-table">
        <div className="cs-matrix-thead">
          <span />
          <span>Architecture</span>
          <span>Worst {data.metricName}</span>
          <span>Regime</span>
          <span>Breakdown</span>
        </div>
        {rows.map((row, idx) => (
          <div
            key={row.id}
            className="cs-matrix-row"
            data-pass={row.pass === true ? "true" : "false"}
            data-diverged={row.diverged || undefined}
          >
            <input
              type="checkbox"
              aria-label={`Select ${row.name} for crossover overlay`}
              checked={!!checked[row.id]}
              onChange={() => toggle(row)}
            />
            <div className="cs-matrix-name">
              <strong title={row.name}>
                {idx === 0 && row.pass === true && (
                  <em className="cs-matrix-crown">#1</em>
                )}
                {row.name}
              </strong>
              <small>
                {row.sourceKind === "variant"
                  ? "Variant"
                  : row.sourceKind === "study"
                    ? "Space"
                    : "CSV"}{" "}
                · {row.worstCase}
              </small>
            </div>
            <div className="cs-matrix-score">
              <b>
                {row.diverged
                  ? "Snowball"
                  : row.scoreDisplay !== null
                    ? `${fmtScore(row.scoreDisplay)}${row.unit ? " " + row.unit : ""}`
                    : "—"}
              </b>
              <span data-ok={row.pass === true || undefined}>
                {row.pass === true ? "PASS" : row.diverged ? "DIV" : "FAIL"}
              </span>
            </div>
            <div className="cs-matrix-regime">
              {row.regime ? (
                <em className="cs-regime-tag">{row.regime}</em>
              ) : (
                <small>Nominal</small>
              )}
            </div>
            <div className="cs-matrix-spark">
              {row.budget ? (
                <>
                  <div className="cs-budget-bar" aria-hidden="true">
                    {row.budget.items.slice(0, 4).map((item, sIdx) => (
                      <span
                        key={item.id}
                        className={`cs-budget-seg cs-seg-${sIdx}`}
                        style={{ width: `${Math.max(4, item.share)}%` }}
                        title={`${item.name}: ${fmtScore(item.displayValue)} ${item.unit} (${Math.round(item.share)}%)`}
                      />
                    ))}
                  </div>
                  <small>
                    {fmtScore(row.budget.totalDisplay)} {row.budget.unit}
                  </small>
                </>
              ) : (
                <small>—</small>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
