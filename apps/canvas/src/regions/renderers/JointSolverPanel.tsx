import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Layers,
  Rocket,
  Ruler,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type { Page } from "../document";
import { solveJointSystem } from "../jointSolver";

type Props = {
  page: Page;
  onClose: () => void;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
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

const DOMAIN_TAG = {
  worksheet: "MATH",
  geometry: "2D",
  transient: "ODE",
} as const;

/** Unified Multi-Domain Joint Inverse Solver & Breakthrough Detector drawer.
 * Simultaneously solves across worksheet equations, 2D Blueprint clearances,
 * State-Space / Mission ODE peaks, and all saved operating corners — or pinpoints
 * the exact contradicting constraints (IIS) and technology breakthrough thresholds. */
export function JointSolverPanel({
  page,
  onClose,
  onPreviewInputs,
  onCommitInputs,
}: Props) {
  const hasMultipleCorners = page.contexts.length > 1;
  const [includeGeometry, setIncludeGeometry] = useState(true);
  const [includeTransient, setIncludeTransient] = useState(true);
  const [allScenarios, setAllScenarios] = useState(true);
  const [committed, setCommitted] = useState(false);

  const result = useMemo(() => {
    try {
      return {
        data: solveJointSystem(page, {
          includeGeometry,
          includeTransient,
          allScenarios: hasMultipleCorners && allScenarios,
        }),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [
    page,
    includeGeometry,
    includeTransient,
    hasMultipleCorners,
    allScenarios,
  ]);

  const data = result.data;

  return (
    <aside
      className="js-panel"
      role="dialog"
      aria-label="Unified multi-domain joint system solver"
      data-joint-solver=""
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="cl-head">
        <Zap size={15} />
        <div className="cl-title">
          <strong>Unified System Solver</strong>
          {data && (
            <span>
              {data.totalGates} gate{data.totalGates === 1 ? "" : "s"}
              {data.counts.geometry > 0 ? ` · ${data.counts.geometry} 2D` : ""}
              {data.counts.transient > 0
                ? ` · ${data.counts.transient} ODE`
                : ""}
              {data.counts.scenarios > 1
                ? ` · ${data.counts.scenarios} corners`
                : ""}
            </span>
          )}
        </div>
        <button
          type="button"
          className="cl-close"
          aria-label="Close unified solver"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>

      {/* Domain Scope Toggles */}
      <div className="js-scope-bar">
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={includeGeometry}
          onClick={() => setIncludeGeometry((v) => !v)}
        >
          2D Clearances
        </button>
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={includeTransient}
          onClick={() => setIncludeTransient((v) => !v)}
        >
          Transient ODEs
        </button>
        {hasMultipleCorners && (
          <button
            type="button"
            className="js-scope-pill"
            aria-pressed={allScenarios}
            onClick={() => setAllScenarios((v) => !v)}
          >
            <Layers size={11} /> All {page.contexts.length} Corners
          </button>
        )}
      </div>

      {result.error ? (
        <div className="cl-empty">{result.error}</div>
      ) : !data || data.totalGates === 0 ? (
        <div className="cl-empty">
          Add constraints, 2D Blueprint clearances, or Duty-Cycle limits to run
          joint feasibility solving.
        </div>
      ) : (
        <div className="js-body">
          {/* Status Summary Banner */}
          <div className="js-banner" data-status={data.status}>
            {data.status === "already-feasible" ? (
              <>
                <CheckCircle2 size={15} />
                <div>
                  <strong>
                    All {data.totalGates}/{data.totalGates} gates satisfied
                  </strong>
                  <small>
                    Current design passes across all active domains
                    {data.counts.scenarios > 1 ? " & corners" : ""}.
                  </small>
                </div>
              </>
            ) : data.status === "solved" ? (
              <>
                <Sparkles size={15} />
                <div>
                  <strong>
                    Joint fix found ({data.beforePassCount} →{" "}
                    {data.afterPassCount}/{data.totalGates} pass)
                  </strong>
                  <small>
                    Converged in {data.iterations} Levenberg-Marquardt{" "}
                    {data.iterations === 1 ? "step" : "steps"}.
                  </small>
                </div>
              </>
            ) : (
              <>
                <AlertTriangle size={15} />
                <div>
                  <strong>
                    Physical wall hit ({data.afterPassCount}/{data.totalGates}{" "}
                    pass)
                  </strong>
                  <small>
                    No point inside normal bounds satisfies all gates
                    simultaneously.
                  </small>
                </div>
              </>
            )}
          </div>

          {/* Joint Variable Changes + Preview / Commit */}
          {data.changes.length > 0 && (
            <section className="js-section">
              <div className="js-sec-head">
                <span>
                  {data.solved
                    ? "Recommended Joint Vector"
                    : "Best-Effort Point"}
                </span>
                <div className="js-sec-acts">
                  <button
                    type="button"
                    className="cl-try-btn"
                    data-joint-preview=""
                    onClick={() =>
                      onPreviewInputs("Unified Joint Solver", data.inputs)
                    }
                  >
                    Preview
                  </button>
                  {data.solved && (
                    <button
                      type="button"
                      className="cl-solve-btn"
                      data-joint-commit=""
                      onClick={() => {
                        onCommitInputs(data.inputs, "Unified Joint Solver");
                        setCommitted(true);
                        setTimeout(() => setCommitted(false), 1200);
                      }}
                    >
                      {committed ? (
                        <>
                          <Check size={12} /> Committed
                        </>
                      ) : (
                        <>
                          <Zap size={12} /> Commit Fix
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
              <div className="js-var-list">
                {data.changes.slice(0, 6).map((c) => (
                  <div key={c.id} className="js-var-row">
                    <strong>{c.name}</strong>
                    <span className="js-var-vals">
                      {fmtVal(c.displayCurrent)} →{" "}
                      <b>
                        {fmtVal(c.displaySolved)} {c.unit}
                      </b>
                    </span>
                    <em
                      className="js-var-delta"
                      data-bound={c.atBound ?? undefined}
                    >
                      {c.deltaPct >= 0 ? "+" : ""}
                      {c.deltaPct.toFixed(0)}%
                      {c.atBound ? ` (${c.atBound})` : ""}
                    </em>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Contradicting Constraints (IIS) */}
          {data.contradictions.length > 0 && (
            <section className="js-section" data-joint-contradictions="">
              <div className="js-sec-head">
                <span>Contradicting Constraints (IIS)</span>
              </div>
              {data.contradictions.slice(0, 3).map((con, idx) => (
                <div key={idx} className="js-iis-card">
                  <div className="js-iis-pair">
                    <span className="js-dom-tag" data-dom={con.gateA.domain}>
                      {DOMAIN_TAG[con.gateA.domain]}
                    </span>
                    <b>{con.gateA.label}</b>
                    <span className="js-iis-vs">vs</span>
                    <span className="js-dom-tag" data-dom={con.gateB.domain}>
                      {DOMAIN_TAG[con.gateB.domain]}
                    </span>
                    <b>{con.gateB.label}</b>
                  </div>
                  <small>{con.summary}</small>
                </div>
              ))}
            </section>
          )}

          {/* Breakthrough Thresholds */}
          {data.breakthroughs.length > 0 && (
            <section className="js-section" data-joint-breakthroughs="">
              <div className="js-sec-head">
                <span>Technology Breakthrough Thresholds</span>
              </div>
              {data.breakthroughs.slice(0, 4).map((bt, idx) => (
                <div key={idx} className="js-bt-row">
                  <div className="js-bt-text">
                    <strong>
                      {bt.kind === "parameter" ? (
                        <Rocket size={12} />
                      ) : (
                        <Ruler size={12} />
                      )}{" "}
                      {bt.label}
                    </strong>
                    <small>{bt.summary}</small>
                  </div>
                  {bt.kind === "parameter" && (
                    <button
                      type="button"
                      className="cl-try-btn"
                      data-bt-preview={bt.id}
                      onClick={() =>
                        onPreviewInputs(`Breakthrough (${bt.label})`, {
                          ...data.inputs,
                          [bt.id]: bt.requiredValue,
                        })
                      }
                    >
                      Try
                    </button>
                  )}
                </div>
              ))}
            </section>
          )}

          {/* Unified Gate Scorecard */}
          <section className="js-section">
            <div className="js-sec-head">
              <span>Unified Gate Scorecard</span>
            </div>
            <div className="js-gate-list">
              {data.gates.map((g) => (
                <div
                  key={g.id}
                  className="js-gate-row"
                  data-pass={g.afterPass ? "true" : "false"}
                >
                  <span className="js-dom-tag" data-dom={g.domain}>
                    {DOMAIN_TAG[g.domain]}
                  </span>
                  <div className="js-gate-info">
                    <strong title={g.label}>{g.label}</strong>
                    {data.counts.scenarios > 1 && (
                      <small>{g.scenarioLabel}</small>
                    )}
                  </div>
                  <span className="js-gate-val">
                    {fmtVal(g.afterValue)}
                    {g.unit ? ` ${g.unit}` : ""}
                  </span>
                  <span
                    className="js-gate-status"
                    data-pass={g.afterPass ? "true" : "false"}
                  >
                    {g.afterPass ? "✓" : "✕"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </aside>
  );
}
