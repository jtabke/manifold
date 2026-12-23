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
import { critiqueJointSolve, solveJointSystem } from "../jointSolver";
import { DecisionFlipSection } from "./DecisionFlipSection";
import { ModelCritiqueBanner } from "./ModelCritiqueBanner";
import { analyzeModelConsistency } from "../modelConsistency";
import { responseQuantity } from "../responsePlot";
import { formatCompactNumber } from "../solverMath";
import { project } from "../worksheetProjection";

type Props = {
  page: Page;
  onClose: () => void;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
};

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
  const [objectiveId, setObjectiveId] = useState("");
  const [objectiveMode, setObjectiveMode] = useState<"min" | "max">("min");
  const [committed, setCommitted] = useState(false);

  const proj = useMemo(() => project(page), [page]);
  const resolvedEquations = useMemo(
    () =>
      page.regions
        .filter((r) => {
          if (proj.kinds[r.id] !== "equation" || proj.errors.has(r.id))
            return false;
          const st = proj.statements.get(r.id);
          const q = responseQuantity(proj, r.id);
          return !!st?.name && !!q && Number.isFinite(q.value);
        })
        .map((r) => ({
          id: r.id,
          name: proj.statements.get(r.id)!.name,
        })),
    [page, proj],
  );
  const activeObjective = resolvedEquations.find((e) => e.id === objectiveId);

  const result = useMemo(() => {
    try {
      const request = {
        includeGeometry,
        includeTransient,
        allScenarios: hasMultipleCorners && allScenarios,
        ...(activeObjective
          ? { objectiveId: activeObjective.id, objectiveMode }
          : {}),
      };
      const data = solveJointSystem(page, request);
      return {
        data,
        critique: critiqueJointSolve(page, request, data),
        error: "",
      };
    } catch (e) {
      return { data: null, critique: null, error: (e as Error).message };
    }
  }, [
    page,
    includeGeometry,
    includeTransient,
    hasMultipleCorners,
    allScenarios,
    activeObjective,
    objectiveMode,
  ]);

  const data = result.data;
  const consistency = useMemo(
    () =>
      analyzeModelConsistency(page, {
        allScenarios: hasMultipleCorners && allScenarios,
      }),
    [page, hasMultipleCorners, allScenarios],
  );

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

      {/* Optional Objective Optimization Bar */}
      {resolvedEquations.length > 0 && (
        <div
          className="js-scope-bar"
          style={{ marginTop: 4, gap: 6, padding: "4px 6px" }}
          data-joint-objective-bar=""
        >
          <select
            className="ei-inline-select"
            style={{ marginLeft: 0, flex: "1 1 150px", maxWidth: "none" }}
            aria-label="Optimization objective"
            data-joint-objective=""
            value={activeObjective ? activeObjective.id : ""}
            onChange={(e) => setObjectiveId(e.target.value)}
          >
            <option value="">Feasibility only (Solve to Pass)</option>
            {resolvedEquations.map((eq) => (
              <option key={eq.id} value={eq.id}>
                Optimize: {eq.name}
              </option>
            ))}
          </select>
          {activeObjective && (
            <div
              className="cl-corners-toggle"
              role="group"
              aria-label="Objective direction"
            >
              <button
                type="button"
                aria-pressed={objectiveMode === "min"}
                data-joint-objective-mode="min"
                onClick={() => setObjectiveMode("min")}
              >
                Min
              </button>
              <button
                type="button"
                aria-pressed={objectiveMode === "max"}
                data-joint-objective-mode="max"
                onClick={() => setObjectiveMode("max")}
              >
                Max
              </button>
            </div>
          )}
        </div>
      )}

      {result.error ? (
        <div className="cl-empty">{result.error}</div>
      ) : !data ||
        (data.totalGates === 0 && data.objectiveAfter === undefined) ? (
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
                    {activeObjective
                      ? `Optimized ${activeObjective.name} (${data.afterPassCount}/${data.totalGates} pass)`
                      : `Joint fix found (${data.beforePassCount} → ${data.afterPassCount}/${data.totalGates} pass)`}
                  </strong>
                  <small>
                    Converged in {data.iterations} Levenberg-Marquardt{" "}
                    {data.iterations === 1 ? "step" : "steps"}.
                  </small>
                </div>
              </>
            ) : data.status === "proven-infeasible" ? (
              <>
                <AlertTriangle size={15} />
                <div>
                  <strong>
                    Proven infeasible ({data.afterPassCount}/{data.totalGates}{" "}
                    pass)
                  </strong>
                  <small>
                    {data.infeasibilityProof?.summary ??
                      "Certified impossible within the configured bounds."}
                  </small>
                </div>
              </>
            ) : (
              <>
                <AlertTriangle size={15} />
                <div>
                  <strong>
                    No solution found ({data.afterPassCount}/{data.totalGates}{" "}
                    pass)
                  </strong>
                  <small>
                    Searched {data.searchSummary.startsAttempted} start
                    {data.searchSummary.startsAttempted === 1 ? "" : "s"} (
                    {data.searchSummary.totalEvaluations} evals) without finding
                    a feasible point — infeasibility is not proven.
                  </small>
                </div>
              </>
            )}
          </div>

          {data.excludedInputs.length > 0 && (
            <div className="ei-hint-muted" data-joint-excluded="">
              Held fixed by role:{" "}
              {data.excludedInputs
                .map((e) => `${e.name} (${e.reason ?? e.role})`)
                .join(", ")}
            </div>
          )}

          {consistency.disagreements.length > 0 && (
            <div
              className="js-banner"
              data-status="no-solution-found"
              data-consistency-warnings=""
            >
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {consistency.disagreements.length} physics model disagreement
                  {consistency.disagreements.length === 1 ? "" : "s"} detected
                </strong>
                {consistency.disagreements.slice(0, 3).map((d) => (
                  <small key={d.id}>{d.summary}</small>
                ))}
              </div>
            </div>
          )}

          <ModelCritiqueBanner critique={result.critique} />
          <DecisionFlipSection
            page={page}
            options={{
              includeGeometry,
              includeTransient,
              allScenarios: hasMultipleCorners && allScenarios,
              ...(data.solved && data.changes.length
                ? { inputs: data.inputs }
                : {}),
            }}
          />

          {/* Objective Improvement Chip */}
          {activeObjective &&
            data.objectiveBefore !== undefined &&
            data.objectiveAfter !== undefined && (
              <div className="js-var-list" data-joint-objective-chip="">
                <div className="js-var-row">
                  <strong>
                    {objectiveMode === "min" ? "Min" : "Max"}{" "}
                    {activeObjective.name}
                  </strong>
                  <span className="js-var-vals">
                    {formatCompactNumber(data.objectiveBefore)} →{" "}
                    <b>
                      {formatCompactNumber(data.objectiveAfter)}
                      {data.objectiveUnit ? ` ${data.objectiveUnit}` : ""}
                    </b>
                  </span>
                  <em className="js-var-delta">
                    {(data.objectiveDeltaPct ?? 0) >= 0 ? "+" : ""}
                    {(data.objectiveDeltaPct ?? 0).toFixed(1)}%
                  </em>
                </div>
              </div>
            )}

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
                      {formatCompactNumber(c.displayCurrent)} →{" "}
                      <b>
                        {formatCompactNumber(c.displaySolved)} {c.unit}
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
                    {formatCompactNumber(g.afterValue)}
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
