import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  Layers,
  Rocket,
  Ruler,
  Sliders,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { compileAndSolveConservationNetwork } from "../conservationPorts";
import type { Page, QuantitySpecEdit } from "../document";
import { canVaryInput } from "../exploration";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import { critiqueJointSolve, solveJointSystem } from "../jointSolver";
import { DecisionFlipSection } from "./DecisionFlipSection";
import { ModelCritiqueBanner } from "./ModelCritiqueBanner";
import { analyzeModelConsistency } from "../modelConsistency";
import type { LiveView } from "../liveView";
import type { SubsystemTemplate } from "../scopedInstances";
import { formatCompactNumber } from "../solverMath";
import { project } from "../worksheetProjection";
import { InspectorComputeTab } from "./InspectorComputeTab";
import { InspectorDslTab } from "./InspectorDslTab";
import {
  InspectorSelectionTab,
  type SelectionKind,
} from "./InspectorSelectionTab";
import { InspectorStudyTab } from "./InspectorStudyTab";

export type InspectorTab = "system" | "selection" | "study" | "dsl" | "compute";

type Props = {
  page: Page;
  selectedId?: string;
  initialTab?: InspectorTab;
  onClose: () => void;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
  onUpdateLiveView: (regionId: string, view: LiveView) => void;
  onSetQuantitySpec?: (regionId: string, spec: QuantitySpecEdit | null) => void;
  onFitCsvCurve?: (req: {
    datasetId: string;
    xColumn: number;
    yColumn: number;
    inputId: string;
    maxKnots: number;
  }) => void;
  onAddSynthesizer?: () => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
  onApplyDsl?: (source: string) => {
    updated: string[];
    added: string[];
    unchanged: number;
  };
  onInsertEquation?: (text: string) => void;
  onSyncTemplate?: (
    template: SubsystemTemplate,
    options?: { preserveInputOverrides?: boolean },
  ) => { synced: string[]; updatedRegions: number };
  onCreateExternalNode?: (
    spec: ExternalComputeNodeSpec,
    title?: string,
  ) => void;
};

const DOMAIN_TAG = {
  worksheet: "MATH",
  geometry: "2D",
  transient: "ODE",
} as const;

/** Unified Context-Aware Right Engineering Inspector Dock.
 * Consolidates System Health & Joint Solve All, Causal Levers, Live Input Scrubbing,
 * CSV Datasheet Calibration & Curve Fitting, and Zero-Code Visual Config for
 * Parametric Blueprints, State-Space Duty Cycles, and BOM Synthesizers. */
export function EngineeringInspectorDock({
  page,
  selectedId,
  initialTab = "system",
  onClose,
  onPreviewInputs,
  onCommitInputs,
  onUpdateLiveView,
  onSetQuantitySpec,
  onFitCsvCurve,
  onAddSynthesizer,
  onHoverObject,
  onFrameObject,
  onApplyDsl,
  onInsertEquation,
  onSyncTemplate,
  onCreateExternalNode,
}: Props) {
  const [tab, setTab] = useState<InspectorTab>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // System Health & Joint Solve state
  const hasMultipleCorners = page.contexts.length > 1;
  const [includeGeometry, setIncludeGeometry] = useState(true);
  const [includeTransient, setIncludeTransient] = useState(true);
  const [allScenarios, setAllScenarios] = useState(true);
  const [objectiveId, setObjectiveId] = useState("");
  const [objectiveMode, setObjectiveMode] = useState<"min" | "max">("min");
  const [committed, setCommitted] = useState(false);

  const proj = useMemo(() => project(page), [page]);
  const selectedRegion = selectedId
    ? page.regions.find((r) => r.id === selectedId)
    : undefined;
  const selectedModel = selectedId
    ? page.models?.find((m) => m.id === selectedId)
    : undefined;

  const resolvedEquations = useMemo(
    () =>
      page.regions
        .filter(
          (r) =>
            proj.kinds[r.id] === "equation" &&
            !proj.errors.has(r.id) &&
            proj.statements.get(r.id)?.name,
        )
        .map((r) => ({
          id: r.id,
          name: proj.statements.get(r.id)!.name,
        })),
    [page, proj],
  );

  const activeObjective = useMemo(
    () => resolvedEquations.find((eq) => eq.id === objectiveId),
    [resolvedEquations, objectiveId],
  );

  // Unified Joint Solver (computed when on System tab)
  const jointRes = useMemo(() => {
    if (tab !== "system") return null;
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
    tab,
    page,
    includeGeometry,
    includeTransient,
    hasMultipleCorners,
    allScenarios,
    activeObjective,
    objectiveMode,
  ]);

  // Selection categorization
  const selectionKind = useMemo<SelectionKind>(() => {
    if (!selectedId) return "none";
    if (selectedModel) return "levers";
    if (selectedRegion?.data) return "csv";
    if (selectedRegion?.liveView) return "liveView";
    const k = proj.kinds[selectedId];
    if (k === "equation" || k === "constraint") return "levers";
    if (k === "quantity" && canVaryInput(page, proj, selectedId))
      return "quantity";
    return "none";
  }, [selectedId, selectedModel, selectedRegion, proj, page]);

  const selectionTitle = useMemo(() => {
    if (selectedModel) return selectedModel.name;
    if (selectedRegion?.data) return selectedRegion.data.name;
    if (selectedRegion?.liveView) return selectedRegion.liveView.title;
    if (selectedId) {
      return (
        proj.statements.get(selectedId)?.name ||
        selectedRegion?.label ||
        "Selection"
      );
    }
    return "Inspector";
  }, [selectedModel, selectedRegion, selectedId, proj]);

  const data = jointRes?.data;
  const consistency = useMemo(
    () =>
      tab === "system"
        ? analyzeModelConsistency(page, {
            allScenarios: hasMultipleCorners && allScenarios,
          })
        : null,
    [tab, page, hasMultipleCorners, allScenarios],
  );
  const solvedNetworks = useMemo(() => {
    if (tab !== "system" || !page.networks?.length) return [];
    return page.networks.map((net) => {
      try {
        return {
          net,
          sol: compileAndSolveConservationNetwork(net, undefined, { page }),
          error: "",
        };
      } catch (err) {
        return { net, sol: null, error: (err as Error).message };
      }
    });
  }, [tab, page]);

  return (
    <aside
      className="ei-dock"
      role="dialog"
      aria-label="Engineering Inspector Dock"
      data-inspector-dock=""
      data-joint-solver={tab === "system" ? "" : undefined}
      data-causal-levers={
        tab === "selection" && selectionKind === "levers" ? "" : undefined
      }
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Unified Dock Header + Mode Tabs */}
      <header className="ei-head">
        <div className="ei-tabs" role="tablist" aria-label="Inspector mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "system"}
            data-inspector-tab="system"
            title="System Health & Joint Solve"
            onClick={() => setTab("system")}
          >
            <Zap size={13} />
            <span>System & Solve</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "selection"}
            data-inspector-tab="selection"
            title="Context-aware Selection Inspector"
            onClick={() => setTab("selection")}
          >
            <Sliders size={13} />
            <span>{selectionKind === "none" ? "Inspect" : selectionTitle}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "study"}
            data-inspector-tab="study"
            title="Pareto Frontier, Monte Carlo Yield & Variant Sweep"
            style={{ flex: "0 1 auto", padding: "5px 6px" }}
            onClick={() => setTab("study")}
          >
            <BarChart3 size={12} />
            <span>Study</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "dsl"}
            data-inspector-tab="dsl"
            title="Bidirectional Live System DSL"
            style={{ flex: "0 1 auto", padding: "5px 6px" }}
            onClick={() => setTab("dsl")}
          >
            <Code2 size={12} />
            <span>DSL</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "compute"}
            data-inspector-tab="compute"
            title="Opt-In External Compute Runner"
            style={{ flex: "0 1 auto", padding: "5px 6px" }}
            onClick={() => setTab("compute")}
          >
            <Cpu size={12} />
            <span>Compute</span>
          </button>
        </div>
        <button
          type="button"
          className="cl-close"
          aria-label="Close inspector dock"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>

      {/* ==================== TAB 1: SYSTEM HEALTH & SOLVE ALL ==================== */}
      {tab === "system" && (
        <div className="ei-scroll">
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

          {jointRes?.error ? (
            <div className="cl-empty">{jointRes.error}</div>
          ) : !data ||
            (data.totalGates === 0 && data.objectiveAfter === undefined) ? (
            <div className="cl-empty">
              Add constraints, 2D Blueprint clearances, or Duty-Cycle limits to
              run unified multi-domain verification & solving.
            </div>
          ) : (
            <div className="js-body">
              <div className="js-banner" data-status={data.status}>
                {data.status === "already-feasible" ? (
                  <>
                    <CheckCircle2 size={15} />
                    <div>
                      <strong>
                        All {data.totalGates}/{data.totalGates} unified gates
                        pass
                      </strong>
                      <small>
                        Verified across Math
                        {data.counts.geometry > 0
                          ? ` · ${data.counts.geometry} 2D`
                          : ""}
                        {data.counts.transient > 0
                          ? ` · ${data.counts.transient} ODE`
                          : ""}
                        {data.counts.scenarios > 1
                          ? ` · ${data.counts.scenarios} corners`
                          : ""}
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
                        {(() => {
                          const failingGate = data.gates.find(
                            (g) => !g.beforePass,
                          );
                          const topLever = data.changes[0];
                          if (failingGate && topLever) {
                            return `Limiting: ${failingGate.label} (${failingGate.scenarioLabel}) · #1 lever: ${topLever.name} ${topLever.deltaPct >= 0 ? "+" : ""}${topLever.deltaPct.toFixed(0)}%`;
                          }
                          return `Converged in ${data.iterations} Levenberg-Marquardt ${data.iterations === 1 ? "step" : "steps"}.`;
                        })()}
                      </small>
                    </div>
                  </>
                ) : data.status === "proven-infeasible" ? (
                  <>
                    <AlertTriangle size={15} />
                    <div>
                      <strong>
                        Proven infeasible ({data.afterPassCount}/
                        {data.totalGates} pass)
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
                        No solution found ({data.afterPassCount}/
                        {data.totalGates} pass)
                      </strong>
                      <small>
                        Searched {data.searchSummary.startsAttempted} start
                        {data.searchSummary.startsAttempted === 1 ? "" : "s"} (
                        {data.searchSummary.totalEvaluations} evals) —
                        infeasibility is not proven.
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

              {consistency && consistency.disagreements.length > 0 && (
                <div
                  className="js-banner"
                  data-status="no-solution-found"
                  data-consistency-warnings=""
                >
                  <AlertTriangle size={15} />
                  <div>
                    <strong>
                      {consistency.disagreements.length} physics model
                      disagreement
                      {consistency.disagreements.length === 1 ? "" : "s"}{" "}
                      detected
                    </strong>
                    {consistency.disagreements.slice(0, 3).map((d) => (
                      <small key={d.id}>{d.summary}</small>
                    ))}
                  </div>
                </div>
              )}

              <ModelCritiqueBanner critique={jointRes?.critique} />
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

              {solvedNetworks.length > 0 && (
                <section className="js-section" data-conservation-networks="">
                  <div className="js-sec-head">
                    <span>Conservation Networks</span>
                    <small className="ei-hint-muted">
                      Unified DC + Transient
                    </small>
                  </div>
                  <div className="js-var-list">
                    {solvedNetworks.map(({ net, sol, error }) => (
                      <div key={net.id} className="js-var-row">
                        <strong>{net.name}</strong>
                        <span className="js-var-vals">
                          {error ? (
                            error
                          ) : sol ? (
                            <>
                              {sol.limitChecks.length > 0
                                ? sol.limitChecks
                                    .map(
                                      (c) =>
                                        `${c.label}: ${formatCompactNumber(c.value)}${c.unit ? ` ${c.unit}` : ""}`,
                                    )
                                    .join(" · ")
                                : `${sol.nodes.length} nodes`}
                            </>
                          ) : null}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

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
                      <div
                        key={c.id}
                        className="js-var-row js-interactive-row"
                        onMouseEnter={() => onHoverObject?.(c.id)}
                        onMouseLeave={() => onHoverObject?.(undefined)}
                        onClick={() => onFrameObject?.(c.id)}
                        title="Hover to pulse on canvas · Click to frame"
                      >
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

              {data.contradictions.length > 0 && (
                <section className="js-section" data-joint-contradictions="">
                  <div className="js-sec-head">
                    <span>Contradicting Constraints (IIS)</span>
                  </div>
                  {data.contradictions.slice(0, 3).map((con, idx) => (
                    <div key={idx} className="js-iis-card">
                      <div className="js-iis-pair">
                        <span
                          className="js-dom-tag"
                          data-dom={con.gateA.domain}
                        >
                          {DOMAIN_TAG[con.gateA.domain]}
                        </span>
                        <b>{con.gateA.label}</b>
                        <span className="js-iis-vs">vs</span>
                        <span
                          className="js-dom-tag"
                          data-dom={con.gateB.domain}
                        >
                          {DOMAIN_TAG[con.gateB.domain]}
                        </span>
                        <b>{con.gateB.label}</b>
                      </div>
                      <small>{con.summary}</small>
                    </div>
                  ))}
                </section>
              )}

              {data.breakthroughs.length > 0 && (
                <section className="js-section" data-joint-breakthroughs="">
                  <div className="js-sec-head">
                    <span>Technology Breakthrough Thresholds</span>
                  </div>
                  {data.breakthroughs.slice(0, 4).map((bt, idx) => (
                    <div
                      key={idx}
                      className="js-bt-row"
                      onMouseEnter={() =>
                        bt.kind === "parameter"
                          ? onHoverObject?.(bt.id)
                          : undefined
                      }
                      onMouseLeave={() => onHoverObject?.(undefined)}
                    >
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

              <section className="js-section">
                <div className="js-sec-head">
                  <span>Unified Gate Scorecard</span>
                  <small className="ei-hint-muted">Hover to highlight</small>
                </div>
                <div className="js-gate-list">
                  {data.gates.map((g) => {
                    const sourceRegionId = g.id.startsWith("ws:")
                      ? g.id.slice(3).split("@")[0]
                      : g.id.split(":")[1];
                    return (
                      <div
                        key={g.id}
                        className="js-gate-row js-interactive-row"
                        data-pass={g.afterPass ? "true" : "false"}
                        data-gate-row={g.id}
                        onMouseEnter={() => onHoverObject?.(sourceRegionId)}
                        onMouseLeave={() => onHoverObject?.(undefined)}
                        onClick={() =>
                          sourceRegionId && onFrameObject?.(sourceRegionId)
                        }
                        title="Hover to highlight on canvas · Click to frame"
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
                    );
                  })}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CONTEXT-AWARE SELECTION INSPECTOR ==================== */}
      {tab === "selection" && (
        <InspectorSelectionTab
          page={page}
          proj={proj}
          selectedId={selectedId}
          selectedRegion={selectedRegion}
          selectedModel={selectedModel}
          selectionKind={selectionKind}
          selectionTitle={selectionTitle}
          resolvedEquations={resolvedEquations}
          onPreviewInputs={onPreviewInputs}
          onCommitInputs={onCommitInputs}
          onUpdateLiveView={onUpdateLiveView}
          onSetQuantitySpec={onSetQuantitySpec}
          onFitCsvCurve={onFitCsvCurve}
          onAddSynthesizer={onAddSynthesizer}
          onHoverObject={onHoverObject}
          onFrameObject={onFrameObject}
          onSyncTemplate={onSyncTemplate}
        />
      )}

      {/* ==================== TAB 3: UNIFIED STUDY STUDIO ==================== */}
      {tab === "study" && (
        <InspectorStudyTab
          page={page}
          onPreviewInputs={onPreviewInputs}
          onCommitInputs={onCommitInputs}
          onHoverObject={onHoverObject}
          onFrameObject={onFrameObject}
        />
      )}

      {/* ==================== TAB 4: BIDIRECTIONAL SYSTEM DSL ==================== */}
      {tab === "dsl" && <InspectorDslTab page={page} onApplyDsl={onApplyDsl} />}

      {/* ==================== TAB 5: OPT-IN EXTERNAL COMPUTE ==================== */}
      {tab === "compute" && (
        <InspectorComputeTab
          page={page}
          onInsertEquation={onInsertEquation}
          onCreateExternalNode={onCreateExternalNode}
        />
      )}
    </aside>
  );
}
