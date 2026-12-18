import { useMemo, useState } from "react";
import { X, Zap } from "lucide-react";
import type { Page } from "../document";
import { analyzeCausalLevers } from "../causalLevers";

type Props = {
  page: Page;
  targetId: string;
  onClose: () => void;
  onPreviewInput: (source: string, inputId: string, value: number) => void;
  onOpenJointSolver?: () => void;
};

function fmtVal(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) < 1e-12) return "0";
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(0);
  if (abs >= 100) return n.toFixed(1);
  if (abs >= 10) return n.toFixed(2);
  return Number(n.toPrecision(3)).toString();
}

/** Floating compiled auto-diff Causal Levers & "Solve to Pass" X-Ray popover.
 * Ranks editable upstream drivers by exact normalized sensitivity (∂y/∂x)
 * and lets engineers preview -10% / +10% or exact 1-variable fixes across
 * the entire canvas via the shared live trial pipeline. */
export function CausalLeversPopover({
  page,
  targetId,
  onClose,
  onPreviewInput,
  onOpenJointSolver,
}: Props) {
  const hasMultipleCorners = page.contexts.length > 1;
  const [allScenarios, setAllScenarios] = useState(hasMultipleCorners);
  const analysis = useMemo(() => {
    try {
      return {
        data: analyzeCausalLevers(page, {
          target: targetId,
          limit: 6,
          allScenarios: hasMultipleCorners && allScenarios,
        }),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, targetId, hasMultipleCorners, allScenarios]);

  const data = analysis.data;
  const maxElast = data
    ? Math.max(1, ...data.levers.map((l) => Math.abs(l.elasticityPct)))
    : 1;

  return (
    <aside
      className="cl-popover"
      role="dialog"
      aria-label="Causal levers sensitivity X-ray"
      data-causal-levers=""
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="cl-head">
        <Zap size={14} />
        <div className="cl-title">
          <strong>{data ? data.name : "Causal Levers"}</strong>
          {data && (
            <span>
              {fmtVal(data.displayValue)} {data.unit}
              {data.kind === "constraint" && (
                <em data-pass={data.pass ? "true" : "false"}>
                  {data.pass ? "✓ Pass" : "✗ Fail"}
                </em>
              )}
              {data.compiled && (
                <i title="Exact Float64 dual-number auto-diff">auto-diff</i>
              )}
            </span>
          )}
        </div>
        <button
          type="button"
          className="cl-close"
          aria-label="Close causal levers"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>

      {hasMultipleCorners && (
        <div className="cl-corners-bar" data-cl-corners="">
          <div
            className="cl-corners-toggle"
            role="group"
            aria-label="Corner scope"
          >
            <button
              type="button"
              aria-pressed={!allScenarios}
              onClick={() => setAllScenarios(false)}
            >
              Active
            </button>
            <button
              type="button"
              aria-pressed={allScenarios}
              onClick={() => setAllScenarios(true)}
            >
              Worst across {page.contexts.length} corners
            </button>
          </div>
          {data?.limitingScenario && (
            <span
              className="cl-limiting-pill"
              data-limiting-corner={data.limitingScenario.id}
            >
              Limiting: <b>{data.limitingScenario.label}</b>
            </span>
          )}
        </div>
      )}

      {analysis.error ? (
        <div className="cl-empty">{analysis.error}</div>
      ) : !data || !data.levers.length ? (
        <div className="cl-empty">
          No editable upstream inputs drive this quantity.
        </div>
      ) : (
        <div className="cl-list">
          {data.levers.map((lever, idx) => {
            const pctWidth = Math.max(
              6,
              Math.round((Math.abs(lever.elasticityPct) / maxElast) * 100),
            );
            const sign = lever.deltaAtPlus10PctDisplay >= 0 ? "+" : "";
            const tone = lever.elasticityPct >= 0 ? "pos" : "neg";
            return (
              <div key={lever.id} className="cl-row" data-lever-id={lever.id}>
                <div className="cl-row-top">
                  <span className="cl-rank">#{idx + 1}</span>
                  <strong title={lever.name}>{lever.name}</strong>
                  <small>
                    {fmtVal(lever.displayValue)} {lever.unit}
                  </small>
                  <span className="cl-impact" data-tone={tone}>
                    +10% → {sign}
                    {fmtVal(lever.deltaAtPlus10PctDisplay)} {data.unit}
                  </span>
                </div>
                <div className="cl-bar-track">
                  <div
                    className="cl-bar-fill"
                    data-tone={tone}
                    style={{ width: `${pctWidth}%` }}
                  />
                </div>
                <div className="cl-actions">
                  <button
                    type="button"
                    className="cl-try-btn"
                    title={`Preview ${lever.name} at -10% across the entire canvas`}
                    onClick={() =>
                      onPreviewInput(
                        `Causal Lever (${lever.name} -10%)`,
                        lever.id,
                        lever.minus10Value,
                      )
                    }
                  >
                    Try −10%
                  </button>
                  <button
                    type="button"
                    className="cl-try-btn"
                    title={`Preview ${lever.name} at +10% across the entire canvas`}
                    onClick={() =>
                      onPreviewInput(
                        `Causal Lever (${lever.name} +10%)`,
                        lever.id,
                        lever.plus10Value,
                      )
                    }
                  >
                    Try +10%
                  </button>
                  {lever.solveToPass && (
                    <button
                      type="button"
                      className="cl-solve-btn"
                      data-solve-to-pass={lever.id}
                      title={`Preview exact 1-variable fix (${lever.name} = ${lever.solveToPass.formatted}) across the entire canvas`}
                      onClick={() =>
                        onPreviewInput(
                          `Solve to pass (${lever.name})`,
                          lever.id,
                          lever.solveToPass!.value,
                        )
                      }
                    >
                      <Zap size={11} /> Solve → {lever.solveToPass.formatted} (
                      {lever.solveToPass.deltaPct >= 0 ? "+" : ""}
                      {lever.solveToPass.deltaPct.toFixed(0)}%)
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {onOpenJointSolver && (
        <div className="cl-footer">
          <button
            type="button"
            className="cl-joint-link"
            onClick={onOpenJointSolver}
          >
            <Zap size={12} /> Open Unified Multi-Constraint Solver (Solve All) →
          </button>
        </div>
      )}
    </aside>
  );
}
