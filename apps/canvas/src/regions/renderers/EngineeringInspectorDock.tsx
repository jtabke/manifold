import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Code2,
  Compass,
  Cpu,
  Crosshair,
  Database,
  GitBranch,
  Layers,
  RefreshCw,
  Rocket,
  Ruler,
  Shield,
  Sliders,
  Sparkles,
  Table2,
  Target,
  X,
  Zap,
} from "lucide-react";
import { analyzeCausalLevers } from "../causalLevers";
import { numericCell, readCsv } from "../dataSources";
import type { Page } from "../document";
import { canVaryInput } from "../exploration";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import { solveJointSystem } from "../jointSolver";
import type { LiveView } from "../liveView";
import {
  calibrateModelToCsv,
  type ModelCalibrationResult,
} from "../modelCalibration";
import type { NestedModel } from "../models";
import { responseQuantity } from "../responsePlot";
import {
  listScopedInstances,
  rewriteTemplateEquation,
  type SubsystemTemplate,
  type SubsystemTemplateEquation,
  type SubsystemTemplateInput,
  type SubsystemTemplateVariant,
} from "../scopedInstances";
import { formatCompactNumber } from "../solverMath";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";
import { InspectorComputeTab } from "./InspectorComputeTab";
import { InspectorDslTab } from "./InspectorDslTab";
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

  // Causal levers state
  const [leverAllCorners, setLeverAllCorners] = useState(hasMultipleCorners);

  // Input scrubber state
  const [scrubVal, setScrubVal] = useState<number | null>(null);
  useEffect(() => setScrubVal(null), [selectedId]);

  // Scoped Template Sync state (for definition-linked NestedModels)
  const [templateEqDrafts, setTemplateEqDrafts] = useState<
    Record<string, string>
  >({});
  const [templateSyncStatus, setTemplateSyncStatus] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // CSV Datasheet Studio state
  const [csvSubTab, setCsvSubTab] = useState<"calibrate" | "curve">(
    "calibrate",
  );
  const [csvX, setCsvX] = useState(0);
  const [csvY, setCsvY] = useState(1);
  const [csvInput, setCsvInput] = useState("");
  const [csvOutput, setCsvOutput] = useState("");
  const [csvKnots, setCsvKnots] = useState(12);
  const [calState, setCalState] = useState<{
    data: ModelCalibrationResult | null;
    error: string;
  } | null>(null);
  useEffect(() => {
    setCalState(null);
  }, [selectedId]);

  const proj = useMemo(() => project(page), [page]);
  const selectedRegion = selectedId
    ? page.regions.find((r) => r.id === selectedId)
    : undefined;
  const selectedModel = selectedId
    ? page.models?.find((m) => m.id === selectedId)
    : undefined;

  // Definition-linked scoped subsystem metadata & derived editable template
  const scopedTemplateContext = useMemo(() => {
    const defId = selectedModel?.componentOrigin?.definition;
    if (!selectedModel || !defId) return null;
    const instances = listScopedInstances(page, defId);
    const derived = deriveTemplateFromModel(page, selectedModel);
    return {
      definition: defId,
      revision: selectedModel.componentOrigin!.definitionRevision,
      instances,
      derived,
    };
  }, [page, selectedModel]);

  useEffect(() => {
    if (!scopedTemplateContext?.derived) {
      setTemplateEqDrafts({});
      setTemplateSyncStatus(null);
      return;
    }
    const next: Record<string, string> = {};
    for (const eq of scopedTemplateContext.derived.equations) {
      next[eq.symbol] = eq.text;
    }
    setTemplateEqDrafts(next);
    setTemplateSyncStatus(null);
  }, [
    selectedModel?.id,
    scopedTemplateContext?.definition,
    scopedTemplateContext?.revision,
  ]);

  const editableInputs = useMemo(
    () =>
      page.regions
        .filter((r) => canVaryInput(page, proj, r.id))
        .map((r) => ({
          id: r.id,
          name: proj.statements.get(r.id)?.name || r.id,
        })),
    [page, proj],
  );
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

  // Auto-select sensible defaults for CSV studio
  useEffect(() => {
    if (
      editableInputs.length &&
      (!csvInput || !editableInputs.some((i) => i.id === csvInput))
    ) {
      setCsvInput(editableInputs[0].id);
    }
    if (
      resolvedEquations.length &&
      (!csvOutput || !resolvedEquations.some((o) => o.id === csvOutput))
    ) {
      setCsvOutput(resolvedEquations[0].id);
    }
  }, [editableInputs, resolvedEquations, csvInput, csvOutput]);

  const activeObjective = useMemo(
    () => resolvedEquations.find((eq) => eq.id === objectiveId),
    [resolvedEquations, objectiveId],
  );

  // Unified Joint Solver (computed when on System tab)
  const jointRes = useMemo(() => {
    if (tab !== "system") return null;
    try {
      return {
        data: solveJointSystem(page, {
          includeGeometry,
          includeTransient,
          allScenarios: hasMultipleCorners && allScenarios,
          ...(activeObjective
            ? { objectiveId: activeObjective.id, objectiveMode }
            : {}),
        }),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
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
  const selectionKind = useMemo(() => {
    if (!selectedId) return "none" as const;
    if (selectedModel) return "levers" as const;
    if (selectedRegion?.data) return "csv" as const;
    if (selectedRegion?.liveView) return "liveView" as const;
    const k = proj.kinds[selectedId];
    if (k === "equation" || k === "constraint") return "levers" as const;
    if (k === "quantity" && canVaryInput(page, proj, selectedId))
      return "quantity" as const;
    return "none" as const;
  }, [selectedId, selectedModel, selectedRegion, proj, page]);

  // Causal Levers analysis for selected equation/constraint/model
  const leverRes = useMemo(() => {
    if (tab !== "selection" || selectionKind !== "levers" || !selectedId)
      return null;
    try {
      return {
        data: analyzeCausalLevers(page, {
          target: selectedId,
          limit: 6,
          allScenarios: hasMultipleCorners && leverAllCorners,
        }),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [
    tab,
    selectionKind,
    selectedId,
    page,
    hasMultipleCorners,
    leverAllCorners,
  ]);

  // Selected Input Quantity metadata for live scrubbing
  const selectedInputMeta = useMemo(() => {
    if (selectionKind !== "quantity" || !selectedId) return null;
    const st = proj.statements.get(selectedId);
    const q = responseQuantity(proj, selectedId);
    if (!st || !q || !Number.isFinite(q.value)) return null;
    const u = worksheetInputUnit(st, q);
    const base = q.value;
    const lo = base > 0 ? base * 0.25 : base - Math.max(10, Math.abs(base) * 2);
    const hi = base > 0 ? base * 2.5 : base + Math.max(10, Math.abs(base) * 2);
    return {
      id: selectedId,
      name: st.name,
      base,
      lo,
      hi,
      unit: u.label && u.label !== "1" ? u.label : "",
      fromBase: u.fromBase,
    };
  }, [selectionKind, selectedId, proj]);

  // CSV numeric columns for Datasheet Studio
  const csvMeta = useMemo(() => {
    if (selectionKind !== "csv" || !selectedRegion?.data) return null;
    const table = readCsv(selectedRegion.data);
    const numCols = table.headers
      .map((_, i) => i)
      .filter((c) => {
        let n = 0;
        for (const row of table.rows) {
          if (numericCell(row[c] || "")) n++;
          if (n >= 2) return true;
        }
        return false;
      });
    return { data: selectedRegion.data, table, numCols };
  }, [selectionKind, selectedRegion]);

  useEffect(() => {
    if (csvMeta && csvMeta.numCols.length >= 2) {
      if (!csvMeta.numCols.includes(csvX)) setCsvX(csvMeta.numCols[0]);
      if (!csvMeta.numCols.includes(csvY) || csvY === csvMeta.numCols[0]) {
        setCsvY(csvMeta.numCols[1]);
      }
    }
  }, [csvMeta, csvX, csvY]);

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
                ) : (
                  <>
                    <AlertTriangle size={15} />
                    <div>
                      <strong>
                        Physical wall hit ({data.afterPassCount}/
                        {data.totalGates} pass)
                      </strong>
                      <small>
                        No point inside normal bounds satisfies all gates
                        simultaneously.
                      </small>
                    </div>
                  </>
                )}
              </div>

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
        <div className="ei-scroll">
          {selectionKind === "none" && (
            <div className="ei-empty-card">
              <Crosshair size={20} />
              <strong>Select any object on the canvas</strong>
              <p>
                Click an equation or check for auto-diff <b>Causal Levers</b>,
                an input variable for <b>60fps live scrubbing</b>, a CSV table
                for <b>Test-Data Calibration</b>, or a 2D Blueprint / Duty Cycle
                / BOM card for <b>zero-code visual editing</b>.
              </p>
            </div>
          )}

          {/* --- A0. SCOPED TEMPLATE SYNC (Definition-linked NestedModel) --- */}
          {selectedModel?.componentOrigin?.definition &&
            scopedTemplateContext && (
              <div className="js-body" style={{ paddingBottom: 0 }}>
                <section className="js-section" data-scoped-template-sync="">
                  <div className="ei-obj-banner">
                    <GitBranch size={14} />
                    <div>
                      <strong>Scoped Template Sync</strong>
                      <span>
                        <code
                          data-template-definition={
                            scopedTemplateContext.definition
                          }
                          style={{
                            fontFamily:
                              "ui-monospace, SFMono-Regular, Menlo, monospace",
                          }}
                        >
                          {scopedTemplateContext.definition}
                        </code>{" "}
                        ·{" "}
                        <i
                          className="ei-pill-tag"
                          title={`Definition revision: ${scopedTemplateContext.revision}`}
                        >
                          {scopedTemplateContext.revision}
                        </i>
                      </span>
                    </div>
                  </div>

                  {/* Linked Sibling Instances */}
                  <div className="js-sec-head">
                    <span>
                      Linked Instances ({scopedTemplateContext.instances.length}
                      )
                    </span>
                    <small className="ei-hint-muted">Click to frame</small>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {scopedTemplateContext.instances.map((inst) => {
                      const isCurrent = inst.modelId === selectedModel.id;
                      const revDiff =
                        inst.definitionRevision !==
                        scopedTemplateContext.revision;
                      return (
                        <button
                          key={inst.modelId}
                          type="button"
                          className="js-scope-pill"
                          aria-pressed={isCurrent}
                          data-template-instance={inst.prefix}
                          style={{ flex: "0 0 auto", padding: "3px 8px" }}
                          onMouseEnter={() => onHoverObject?.(inst.modelId)}
                          onMouseLeave={() => onHoverObject?.(undefined)}
                          onClick={() => onFrameObject?.(inst.modelId)}
                          title={`${inst.name} · ${inst.definitionRevision}${inst.activeVariant ? ` · variant: ${inst.activeVariant}` : ""}`}
                        >
                          {inst.prefix}
                          {revDiff ? " (drifted)" : ""}
                        </button>
                      );
                    })}
                  </div>

                  {/* Editable Shared Equations */}
                  {scopedTemplateContext.derived && (
                    <>
                      <div className="js-sec-head">
                        <span>
                          Shared Equations (
                          {scopedTemplateContext.derived.equations.length})
                        </span>
                        {scopedTemplateContext.derived.inputs.length > 0 && (
                          <small className="ei-hint-muted">
                            {scopedTemplateContext.derived.inputs.length} input
                            {scopedTemplateContext.derived.inputs.length === 1
                              ? ""
                              : "s"}{" "}
                            preserved
                          </small>
                        )}
                      </div>
                      <div
                        className="ei-form-grid"
                        style={{ gridTemplateColumns: "1fr" }}
                      >
                        {scopedTemplateContext.derived.equations.map((eq) => (
                          <label key={eq.symbol}>
                            <span>{eq.symbol}</span>
                            <input
                              type="text"
                              spellCheck={false}
                              data-template-eq={eq.symbol}
                              value={templateEqDrafts[eq.symbol] ?? eq.text}
                              style={{
                                fontFamily:
                                  "ui-monospace, SFMono-Regular, Menlo, monospace",
                                fontSize: 11,
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTemplateEqDrafts((prev) => ({
                                  ...prev,
                                  [eq.symbol]: val,
                                }));
                                setTemplateSyncStatus(null);
                              }}
                            />
                          </label>
                        ))}
                      </div>

                      <div className="js-sec-acts" style={{ marginTop: 2 }}>
                        <button
                          type="button"
                          className="cl-try-btn"
                          onClick={() => {
                            const reset: Record<string, string> = {};
                            for (const eq of scopedTemplateContext.derived!
                              .equations) {
                              reset[eq.symbol] = eq.text;
                            }
                            setTemplateEqDrafts(reset);
                            setTemplateSyncStatus(null);
                          }}
                          title="Reset draft equations to selected instance"
                        >
                          <RefreshCw size={11} /> Reset
                        </button>
                        <button
                          type="button"
                          className="cl-solve-btn"
                          data-sync-template-btn=""
                          disabled={!onSyncTemplate}
                          onClick={() => {
                            if (
                              !onSyncTemplate ||
                              !scopedTemplateContext.derived
                            )
                              return;
                            try {
                              const base = scopedTemplateContext.derived;
                              const nextEquations: SubsystemTemplateEquation[] =
                                base.equations.map((eq) => ({
                                  ...eq,
                                  text: (
                                    templateEqDrafts[eq.symbol] ?? eq.text
                                  ).trim(),
                                }));
                              const nextVariants = base.variants?.map((v) => {
                                if (v.id !== selectedModel.activeVariant) {
                                  return v;
                                }
                                const updatedVarEqs = { ...v.equations };
                                for (const eq of nextEquations) {
                                  if (Object.hasOwn(updatedVarEqs, eq.symbol)) {
                                    updatedVarEqs[eq.symbol] = eq.text;
                                  }
                                }
                                return { ...v, equations: updatedVarEqs };
                              });
                              const updatedTemplate: SubsystemTemplate = {
                                ...base,
                                equations: nextEquations,
                                ...(nextVariants?.length
                                  ? { variants: nextVariants }
                                  : {}),
                              };
                              const res = onSyncTemplate(updatedTemplate, {
                                preserveInputOverrides: true,
                              });
                              setTemplateSyncStatus({
                                kind: "ok",
                                text: `Synced ${res.synced.length} instance${res.synced.length === 1 ? "" : "s"} (${res.updatedRegions} region${res.updatedRegions === 1 ? "" : "s"} updated).`,
                              });
                            } catch (err) {
                              setTemplateSyncStatus({
                                kind: "error",
                                text:
                                  err instanceof Error
                                    ? err.message
                                    : String(err),
                              });
                            }
                          }}
                          title={
                            onSyncTemplate
                              ? "Propagate shared equations to all linked instances while preserving input overrides"
                              : "Template sync handler unavailable"
                          }
                        >
                          <Layers size={11} /> Sync All{" "}
                          {scopedTemplateContext.instances.length} Instance
                          {scopedTemplateContext.instances.length === 1
                            ? ""
                            : "s"}
                        </button>
                      </div>

                      {templateSyncStatus && (
                        <div
                          className="js-banner"
                          data-status={
                            templateSyncStatus.kind === "ok"
                              ? "already-feasible"
                              : "infeasible"
                          }
                          data-sync-template-status={templateSyncStatus.kind}
                        >
                          {templateSyncStatus.kind === "ok" ? (
                            <CheckCircle2 size={14} />
                          ) : (
                            <AlertTriangle size={14} />
                          )}
                          <div>
                            <strong>
                              {templateSyncStatus.kind === "ok"
                                ? "Template Synced"
                                : "Sync Failed"}
                            </strong>
                            <small>{templateSyncStatus.text}</small>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
              </div>
            )}

          {/* --- A. CAUSAL LEVERS (Equation / Constraint / Model) --- */}
          {selectionKind === "levers" && leverRes && (
            <div className="ei-section-wrap">
              <div className="ei-obj-banner">
                <Zap size={14} />
                <div>
                  <strong>{leverRes.data?.name ?? selectionTitle}</strong>
                  {leverRes.data && (
                    <span>
                      {formatCompactNumber(leverRes.data.displayValue)}{" "}
                      {leverRes.data.unit}
                      {leverRes.data.kind === "constraint" && (
                        <em data-pass={leverRes.data.pass ? "true" : "false"}>
                          {leverRes.data.pass ? " ✓ Pass" : " ✗ Fail"}
                        </em>
                      )}
                      {leverRes.data.compiled && (
                        <i className="ei-pill-tag">auto-diff</i>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {hasMultipleCorners && (
                <div className="cl-corners-bar" data-cl-corners="">
                  <div
                    className="cl-corners-toggle"
                    role="group"
                    aria-label="Corner scope"
                  >
                    <button
                      type="button"
                      aria-pressed={!leverAllCorners}
                      onClick={() => setLeverAllCorners(false)}
                    >
                      Active
                    </button>
                    <button
                      type="button"
                      aria-pressed={leverAllCorners}
                      onClick={() => setLeverAllCorners(true)}
                    >
                      Worst across {page.contexts.length} corners
                    </button>
                  </div>
                  {leverRes.data?.limitingScenario && (
                    <span
                      className="cl-limiting-pill"
                      data-limiting-corner={leverRes.data.limitingScenario.id}
                    >
                      Limiting: <b>{leverRes.data.limitingScenario.label}</b>
                    </span>
                  )}
                </div>
              )}

              {leverRes.error ? (
                <div className="cl-empty">{leverRes.error}</div>
              ) : !leverRes.data?.levers.length ? (
                <div className="cl-empty">
                  No editable upstream inputs drive this quantity.
                </div>
              ) : (
                <div className="cl-list">
                  {leverRes.data.levers.map((lever, idx) => {
                    const maxElast = Math.max(
                      1,
                      ...leverRes.data!.levers.map((l) =>
                        Math.abs(l.elasticityPct),
                      ),
                    );
                    const pctWidth = Math.max(
                      6,
                      Math.round(
                        (Math.abs(lever.elasticityPct) / maxElast) * 100,
                      ),
                    );
                    const sign = lever.deltaAtPlus10PctDisplay >= 0 ? "+" : "";
                    const tone = lever.elasticityPct >= 0 ? "pos" : "neg";
                    return (
                      <div
                        key={lever.id}
                        className="cl-row js-interactive-row"
                        data-lever-id={lever.id}
                        onMouseEnter={() => onHoverObject?.(lever.id)}
                        onMouseLeave={() => onHoverObject?.(undefined)}
                      >
                        <div className="cl-row-top">
                          <span className="cl-rank">#{idx + 1}</span>
                          <strong title={lever.name}>{lever.name}</strong>
                          <small>
                            {formatCompactNumber(lever.displayValue)}{" "}
                            {lever.unit}
                          </small>
                          <span className="cl-impact" data-tone={tone}>
                            +10% → {sign}
                            {formatCompactNumber(
                              lever.deltaAtPlus10PctDisplay,
                            )}{" "}
                            {leverRes.data!.unit}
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
                            onClick={() =>
                              onPreviewInputs(
                                `Causal Lever (${lever.name} -10%)`,
                                { [lever.id]: lever.minus10Value },
                              )
                            }
                          >
                            Try −10%
                          </button>
                          <button
                            type="button"
                            className="cl-try-btn"
                            onClick={() =>
                              onPreviewInputs(
                                `Causal Lever (${lever.name} +10%)`,
                                { [lever.id]: lever.plus10Value },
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
                              onClick={() =>
                                onPreviewInputs(
                                  `Solve to pass (${lever.name})`,
                                  { [lever.id]: lever.solveToPass!.value },
                                )
                              }
                            >
                              <Zap size={11} /> Solve →{" "}
                              {lever.solveToPass.formatted} (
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
            </div>
          )}

          {/* --- B. LIVE INPUT QUANTITY SCRUBBER --- */}
          {selectionKind === "quantity" && selectedInputMeta && (
            <div className="js-body">
              <div className="ei-obj-banner">
                <Sliders size={14} />
                <div>
                  <strong>{selectedInputMeta.name}</strong>
                  <span>
                    Current:{" "}
                    <b>
                      {formatCompactNumber(
                        selectedInputMeta.fromBase(selectedInputMeta.base),
                      )}{" "}
                      {selectedInputMeta.unit}
                    </b>
                  </span>
                </div>
              </div>
              <section className="js-section">
                <div className="js-sec-head">
                  <span>60fps Live Cross-Card Scrubber</span>
                  <b>
                    {formatCompactNumber(
                      selectedInputMeta.fromBase(
                        scrubVal ?? selectedInputMeta.base,
                      ),
                    )}{" "}
                    {selectedInputMeta.unit}
                  </b>
                </div>
                <input
                  type="range"
                  className="ei-range"
                  aria-label={`Live scrub ${selectedInputMeta.name}`}
                  min={selectedInputMeta.lo}
                  max={selectedInputMeta.hi}
                  step={(selectedInputMeta.hi - selectedInputMeta.lo) / 160}
                  value={scrubVal ?? selectedInputMeta.base}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setScrubVal(v);
                    onPreviewInputs(
                      `Inspector Scrub (${selectedInputMeta.name})`,
                      {
                        [selectedInputMeta.id]: v,
                      },
                    );
                  }}
                />
                <div className="ei-range-bounds">
                  <span>
                    {formatCompactNumber(
                      selectedInputMeta.fromBase(selectedInputMeta.lo),
                    )}{" "}
                    {selectedInputMeta.unit}
                  </span>
                  <span>
                    {formatCompactNumber(
                      selectedInputMeta.fromBase(selectedInputMeta.hi),
                    )}{" "}
                    {selectedInputMeta.unit}
                  </span>
                </div>
                {scrubVal !== null &&
                  Math.abs(scrubVal - selectedInputMeta.base) > 1e-12 && (
                    <div className="js-sec-acts">
                      <button
                        type="button"
                        className="cl-try-btn"
                        onClick={() => {
                          setScrubVal(null);
                          onPreviewInputs(selectedInputMeta.name, {
                            [selectedInputMeta.id]: selectedInputMeta.base,
                          });
                        }}
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        className="cl-solve-btn"
                        onClick={() => {
                          onCommitInputs(
                            { [selectedInputMeta.id]: scrubVal },
                            `Scrub ${selectedInputMeta.name}`,
                          );
                          setScrubVal(null);
                        }}
                      >
                        ✓ Commit value
                      </button>
                    </div>
                  )}
              </section>
            </div>
          )}

          {/* --- C. CSV DATASHEET STUDIO (Calibrate + Fit Curve + BOM Synthesizer) --- */}
          {selectionKind === "csv" && csvMeta && selectedId && (
            <div className="js-body">
              <div className="ei-obj-banner">
                <Database size={14} />
                <div>
                  <strong>{csvMeta.data.name}</strong>
                  <span>
                    {csvMeta.table.rows.length} rows ·{" "}
                    {csvMeta.table.headers.length} columns
                  </span>
                </div>
              </div>

              <div className="cl-corners-toggle" role="group">
                <button
                  type="button"
                  aria-pressed={csvSubTab === "calibrate"}
                  onClick={() => setCsvSubTab("calibrate")}
                >
                  <Target size={12} /> Calibrate Model
                </button>
                <button
                  type="button"
                  aria-pressed={csvSubTab === "curve"}
                  onClick={() => setCsvSubTab("curve")}
                >
                  ƒ(x) Fit interp()
                </button>
              </div>

              {csvMeta.numCols.length < 2 ? (
                <div className="cl-empty">
                  This CSV needs at least 2 numeric columns for calibration or
                  curve fitting.
                </div>
              ) : csvSubTab === "calibrate" ? (
                <section className="js-section" data-dock-calibrate="">
                  <div className="ei-form-grid">
                    <label>
                      X Column
                      <select
                        value={csvX}
                        onChange={(e) => setCsvX(Number(e.target.value))}
                      >
                        {csvMeta.numCols.map((c) => (
                          <option key={c} value={c}>
                            {csvMeta.table.headers[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Measured Y
                      <select
                        value={csvY}
                        onChange={(e) => setCsvY(Number(e.target.value))}
                      >
                        {csvMeta.numCols.map((c) => (
                          <option key={c} value={c}>
                            {csvMeta.table.headers[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Sweep Input
                      <select
                        value={csvInput}
                        onChange={(e) => setCsvInput(e.target.value)}
                      >
                        {editableInputs.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Model Output
                      <select
                        value={csvOutput}
                        onChange={(e) => setCsvOutput(e.target.value)}
                      >
                        {resolvedEquations.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button
                    type="button"
                    className="cl-solve-btn"
                    style={{ marginLeft: 0 }}
                    disabled={!csvInput || !csvOutput || csvX === csvY}
                    onClick={() => {
                      try {
                        const res = calibrateModelToCsv(page, {
                          datasetId: selectedId,
                          xColumn: csvX,
                          yColumn: csvY,
                          inputId: csvInput,
                          outputId: csvOutput,
                        });
                        setCalState({ data: res, error: "" });
                      } catch (e) {
                        setCalState({
                          data: null,
                          error: (e as Error).message,
                        });
                      }
                    }}
                  >
                    <Target size={12} /> Run Levenberg-Marquardt Calibration
                  </button>
                  {calState?.error && (
                    <small className="csv-cal-err">{calState.error}</small>
                  )}
                  {calState?.data && (
                    <div className="js-section">
                      <div className="js-banner" data-status="solved">
                        <CheckCircle2 size={14} />
                        <div>
                          <strong>
                            RMSE {calState.data.beforeRmse.toPrecision(3)} →{" "}
                            {calState.data.afterRmse.toPrecision(3)}{" "}
                            {calState.data.outputUnit}
                          </strong>
                          <small>
                            R² = {calState.data.afterR2.toFixed(4)} across{" "}
                            {calState.data.sampleCount} measurements
                          </small>
                        </div>
                      </div>
                      <div className="js-var-list">
                        {calState.data.parameters.map((pr) => (
                          <div key={pr.id} className="js-var-row">
                            <strong>{pr.name}</strong>
                            <span className="js-var-vals">
                              {formatCompactNumber(pr.displayBefore)} →{" "}
                              <b>
                                {formatCompactNumber(pr.displayAfter)} {pr.unit}
                              </b>
                            </span>
                            <em className="js-var-delta">
                              {pr.deltaPct >= 0 ? "+" : ""}
                              {pr.deltaPct.toFixed(0)}%
                            </em>
                          </div>
                        ))}
                      </div>
                      {calState.data.marginImpact.some((m) => m.flipped) && (
                        <div className="js-iis-card">
                          <strong
                            style={{
                              fontSize: 11,
                              color: "var(--canvas-danger)",
                            }}
                          >
                            <AlertTriangle size={12} /> Calibrated Reality
                            Margin Flips
                          </strong>
                          {calState.data.marginImpact
                            .filter((m) => m.flipped)
                            .map((m) => (
                              <small key={m.id}>
                                {m.label} ({m.scenarioLabel}):{" "}
                                {m.beforePass ? "Pass → FAIL" : "Fail → PASS"}
                              </small>
                            ))}
                        </div>
                      )}
                      <div className="js-sec-acts">
                        <button
                          type="button"
                          className="cl-try-btn"
                          onClick={() =>
                            onPreviewInputs(
                              `Calibrated to ${csvMeta.data.name}`,
                              calState.data!.inputs,
                            )
                          }
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          className="cl-solve-btn"
                          onClick={() =>
                            onCommitInputs(
                              calState.data!.inputs,
                              `Calibrated to ${csvMeta.data.name}`,
                            )
                          }
                        >
                          <Zap size={12} /> Commit Calibrated Model
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <section className="js-section">
                  <div className="ei-form-grid">
                    <label>
                      X Column
                      <select
                        value={csvX}
                        onChange={(e) => setCsvX(Number(e.target.value))}
                      >
                        {csvMeta.numCols.map((c) => (
                          <option key={c} value={c}>
                            {csvMeta.table.headers[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Y Column
                      <select
                        value={csvY}
                        onChange={(e) => setCsvY(Number(e.target.value))}
                      >
                        {csvMeta.numCols.map((c) => (
                          <option key={c} value={c}>
                            {csvMeta.table.headers[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Input Variable
                      <select
                        value={csvInput}
                        onChange={(e) => setCsvInput(e.target.value)}
                      >
                        {editableInputs.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Max Knots
                      <select
                        value={csvKnots}
                        onChange={(e) => setCsvKnots(Number(e.target.value))}
                      >
                        {[6, 8, 12, 16].map((k) => (
                          <option key={k} value={k}>
                            ≤{k}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {onFitCsvCurve && (
                    <button
                      type="button"
                      className="cl-solve-btn"
                      style={{ marginLeft: 0 }}
                      disabled={!csvInput || csvX === csvY}
                      onClick={() =>
                        onFitCsvCurve({
                          datasetId: selectedId,
                          xColumn: csvX,
                          yColumn: csvY,
                          inputId: csvInput,
                          maxKnots: csvKnots,
                        })
                      }
                    >
                      Create compiled interp() curve
                    </button>
                  )}
                </section>
              )}

              {onAddSynthesizer && (
                <button
                  type="button"
                  className="cl-joint-link"
                  onClick={onAddSynthesizer}
                >
                  <Sparkles size={12} /> Build Discrete BOM Synthesizer from
                  CSVs
                </button>
              )}
            </div>
          )}

          {/* --- D. ZERO-CODE VISUAL CONFIG FOR BLUEPRINT / DUTY CYCLE / BOM SYNTHESIZER --- */}
          {selectionKind === "liveView" &&
            selectedRegion?.liveView &&
            selectedId && (
              <div className="js-body" data-dock-liveview="">
                {selectedRegion.liveView.panels.map((panel) => {
                  const updatePanel = (nextPanel: typeof panel) => {
                    onUpdateLiveView(selectedId, {
                      ...selectedRegion.liveView!,
                      panels: selectedRegion.liveView!.panels.map((p) =>
                        p.id === panel.id ? nextPanel : p,
                      ),
                    });
                  };

                  if (
                    panel.kind === "blueprint" &&
                    panel.blueprint.preset === "parametric"
                  ) {
                    const bp = panel.blueprint;
                    return (
                      <section key={panel.id} className="js-section">
                        <div className="ei-obj-banner">
                          <Compass size={14} />
                          <div>
                            <strong>{selectedRegion.liveView!.title}</strong>
                            <span>Parametric 2D Visual Builder</span>
                          </div>
                        </div>
                        {bp.envelope && (
                          <div className="ei-form-grid">
                            <label>
                              Envelope W ({bp.unitLabel ?? "mm"})
                              <input
                                type="number"
                                value={bp.envelope.width ?? 220}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (v > 0)
                                    updatePanel({
                                      ...panel,
                                      blueprint: {
                                        ...bp,
                                        envelope: { ...bp.envelope!, width: v },
                                      },
                                    });
                                }}
                              />
                            </label>
                            <label>
                              Envelope H ({bp.unitLabel ?? "mm"})
                              <input
                                type="number"
                                value={bp.envelope.height ?? 120}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (v > 0)
                                    updatePanel({
                                      ...panel,
                                      blueprint: {
                                        ...bp,
                                        envelope: {
                                          ...bp.envelope!,
                                          height: v,
                                        },
                                      },
                                    });
                                }}
                              />
                            </label>
                          </div>
                        )}
                        <div className="js-sec-head">
                          <span>2D Shapes ({bp.shapes?.length ?? 0})</span>
                          <button
                            type="button"
                            className="cl-try-btn"
                            onClick={() =>
                              updatePanel({
                                ...panel,
                                blueprint: {
                                  ...bp,
                                  shapes: [
                                    ...(bp.shapes ?? []),
                                    {
                                      id: `part-${(bp.shapes?.length ?? 0) + 1}`,
                                      label: `Part ${(bp.shapes?.length ?? 0) + 1}`,
                                      kind: "rect",
                                      x: 0,
                                      y: 28,
                                      width: 40,
                                      height: 24,
                                      role: "part",
                                    },
                                  ],
                                },
                              })
                            }
                          >
                            + Add Part
                          </button>
                        </div>
                        <div className="js-var-list">
                          {(bp.shapes ?? []).map((sh) => (
                            <div key={sh.id} className="js-var-row">
                              <strong>{sh.label}</strong>
                              <small style={{ color: "var(--canvas-muted)" }}>
                                {sh.kind} · ({sh.x ?? 0}, {sh.y ?? 0})
                              </small>
                              <select
                                className="ei-inline-select"
                                aria-label={`Bind ${sh.label} drag variable`}
                                value={sh.dragVarId ?? ""}
                                onChange={(e) => {
                                  const varId = e.target.value || undefined;
                                  updatePanel({
                                    ...panel,
                                    blueprint: {
                                      ...bp,
                                      shapes: (bp.shapes ?? []).map((s) =>
                                        s.id === sh.id
                                          ? {
                                              ...s,
                                              ...(varId
                                                ? {
                                                    dragVarId: varId,
                                                    dragProp:
                                                      s.kind === "circle"
                                                        ? "radius"
                                                        : "width",
                                                    ...(s.kind === "circle"
                                                      ? { radiusId: varId }
                                                      : { widthId: varId }),
                                                  }
                                                : {
                                                    dragVarId: undefined,
                                                    dragProp: undefined,
                                                  }),
                                            }
                                          : s,
                                      ),
                                    },
                                  });
                                }}
                              >
                                <option value="">Static size</option>
                                {editableInputs.map((inp) => (
                                  <option key={inp.id} value={inp.id}>
                                    Bind → {inp.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))}
                        </div>
                        {(bp.clearances ?? []).length > 0 && (
                          <>
                            <div className="js-sec-head">
                              <span>Clearance Min Gaps</span>
                            </div>
                            <div className="js-var-list">
                              {(bp.clearances ?? []).map((cl) => (
                                <div key={cl.id} className="js-var-row">
                                  <strong>{cl.label}</strong>
                                  <input
                                    type="number"
                                    className="ei-num-mini"
                                    min={0}
                                    step={1}
                                    value={cl.minGap ?? 0}
                                    onChange={(e) => {
                                      const v = Number(e.target.value);
                                      if (v >= 0)
                                        updatePanel({
                                          ...panel,
                                          blueprint: {
                                            ...bp,
                                            clearances: (
                                              bp.clearances ?? []
                                            ).map((c) =>
                                              c.id === cl.id
                                                ? { ...c, minGap: v }
                                                : c,
                                            ),
                                          },
                                        });
                                    }}
                                  />
                                  <small>{bp.unitLabel ?? "mm"}</small>
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                      </section>
                    );
                  }

                  if (
                    panel.kind === "mission" &&
                    panel.mission.mode === "state-space"
                  ) {
                    const ms = panel.mission;
                    return (
                      <section key={panel.id} className="js-section">
                        <div className="ei-obj-banner">
                          <Activity size={14} />
                          <div>
                            <strong>{selectedRegion.liveView!.title}</strong>
                            <span>State-Space Duty Cycle Builder</span>
                          </div>
                        </div>
                        <div className="js-sec-head">
                          <span>Phase Durations (seconds)</span>
                        </div>
                        <div className="js-var-list">
                          {(ms.phases ?? []).map((ph) => (
                            <div key={ph.id} className="js-var-row">
                              <strong>{ph.name}</strong>
                              <input
                                type="number"
                                className="ei-num-mini"
                                min={1}
                                step={10}
                                value={ph.durationS ?? 60}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (v > 0)
                                    updatePanel({
                                      ...panel,
                                      mission: {
                                        ...ms,
                                        phases: (ms.phases ?? []).map((p) =>
                                          p.id === ph.id
                                            ? { ...p, durationS: v }
                                            : p,
                                        ),
                                      },
                                    });
                                }}
                              />
                              <small>s</small>
                            </div>
                          ))}
                        </div>
                        <div className="js-sec-head">
                          <span>State Limits</span>
                        </div>
                        <div className="js-var-list">
                          {(ms.states ?? []).map((st) => (
                            <div key={st.id} className="js-var-row">
                              <strong>{st.name}</strong>
                              {st.max !== undefined && (
                                <>
                                  <small>max</small>
                                  <input
                                    type="number"
                                    className="ei-num-mini"
                                    value={st.max}
                                    onChange={(e) => {
                                      const v = Number(e.target.value);
                                      if (Number.isFinite(v))
                                        updatePanel({
                                          ...panel,
                                          mission: {
                                            ...ms,
                                            states: (ms.states ?? []).map(
                                              (s) =>
                                                s.id === st.id
                                                  ? { ...s, max: v }
                                                  : s,
                                            ),
                                          },
                                        });
                                    }}
                                  />
                                </>
                              )}
                              {st.min !== undefined && (
                                <>
                                  <small>min</small>
                                  <input
                                    type="number"
                                    className="ei-num-mini"
                                    value={st.min}
                                    onChange={(e) => {
                                      const v = Number(e.target.value);
                                      if (Number.isFinite(v))
                                        updatePanel({
                                          ...panel,
                                          mission: {
                                            ...ms,
                                            states: (ms.states ?? []).map(
                                              (s) =>
                                                s.id === st.id
                                                  ? { ...s, min: v }
                                                  : s,
                                            ),
                                          },
                                        });
                                    }}
                                  />
                                </>
                              )}
                              <small>{st.unit}</small>
                            </div>
                          ))}
                        </div>
                      </section>
                    );
                  }

                  if (panel.kind === "synthesizer") {
                    const syn = panel.synthesizer;
                    return (
                      <section key={panel.id} className="js-section">
                        <div className="ei-obj-banner">
                          <Table2 size={14} />
                          <div>
                            <strong>{selectedRegion.liveView!.title}</strong>
                            <span>BOM Synthesizer Config</span>
                          </div>
                        </div>
                        <div
                          className="js-scope-bar"
                          style={{
                            padding: 0,
                            border: "none",
                            background: "transparent",
                          }}
                        >
                          <button
                            type="button"
                            className="js-scope-pill"
                            aria-pressed={syn.objectiveMode === "min"}
                            onClick={() =>
                              updatePanel({
                                ...panel,
                                synthesizer: {
                                  ...syn,
                                  objectiveMode:
                                    syn.objectiveMode === "min" ? "max" : "min",
                                },
                              })
                            }
                          >
                            Objective: {syn.objectiveMode.toUpperCase()}
                          </button>
                          <button
                            type="button"
                            className="js-scope-pill"
                            aria-pressed={syn.optimizeContinuous !== false}
                            onClick={() =>
                              updatePanel({
                                ...panel,
                                synthesizer: {
                                  ...syn,
                                  optimizeContinuous:
                                    syn.optimizeContinuous === false,
                                },
                              })
                            }
                          >
                            <Zap size={11} /> Auto-Size Continuous
                          </button>
                          <button
                            type="button"
                            className="js-scope-pill"
                            aria-pressed={syn.includeLiveConstraints !== false}
                            onClick={() =>
                              updatePanel({
                                ...panel,
                                synthesizer: {
                                  ...syn,
                                  includeLiveConstraints:
                                    syn.includeLiveConstraints === false,
                                },
                              })
                            }
                          >
                            <Shield size={11} /> Enforce 2D + ODE Gates
                          </button>
                        </div>
                      </section>
                    );
                  }

                  return (
                    <div key={panel.id} className="cl-empty">
                      Use the card header controls or switch to{" "}
                      <b>System & Solve</b> for unified multi-domain analysis.
                    </div>
                  );
                })}
              </div>
            )}
        </div>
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

/** Derive an editable `SubsystemTemplate` from a definition-linked `NestedModel`
 * by AST-rewriting its scoped member equations and variants back to local symbol names. */
function deriveTemplateFromModel(
  page: Page,
  model: NestedModel,
): SubsystemTemplate | null {
  const origin = model.componentOrigin;
  if (!origin?.definition) return null;
  const proj = project(page, "original");
  const regionById = new Map(page.regions.map((r) => [r.id, r]));
  const rowsEntries = Object.entries(origin.rows);
  if (rowsEntries.length === 0) return null;

  // Infer actual prefix from scoped member statements if needed
  let prefix = origin.instance;
  for (const [localSym, rid] of rowsEntries) {
    const stmt = proj.statements.get(rid);
    if (stmt && stmt.name.endsWith(`_${localSym}`)) {
      prefix = stmt.name.slice(0, -(localSym.length + 1));
      break;
    }
  }

  const reverseRename = new Map<string, string>();
  const ridToLocal = new Map<string, string>();
  for (const [localSym, rid] of rowsEntries) {
    reverseRename.set(`${prefix}_${localSym}`, localSym);
    const stmt = proj.statements.get(rid);
    if (stmt?.name && stmt.name !== localSym) {
      reverseRename.set(stmt.name, localSym);
    }
    ridToLocal.set(rid, localSym);
  }

  const unscopeText = (rawText: string): string => {
    try {
      return rewriteTemplateEquation(rawText, reverseRename, 3);
    } catch {
      return rawText;
    }
  };

  const inputIdSet = new Set(model.inputs);
  const outputIdSet = new Set(model.outputs);
  const inputs: SubsystemTemplateInput[] = [];
  const equations: SubsystemTemplateEquation[] = [];
  const outputs: string[] = [];

  for (const [localSym, rid] of rowsEntries) {
    const region = regionById.get(rid);
    if (!region) continue;
    const stmt = proj.statements.get(rid);
    const localText = unscopeText(region.text);
    const isInput = inputIdSet.has(rid) && stmt?.relation === "=";
    if (isInput) {
      inputs.push({
        symbol: localSym,
        defaultText: localText,
        ...(region.displayUnit ? { displayUnit: region.displayUnit } : {}),
        ...(region.label ? { label: region.label } : {}),
      });
    } else {
      equations.push({
        symbol: localSym,
        text: localText,
        ...(region.displayUnit ? { displayUnit: region.displayUnit } : {}),
        ...(region.label ? { label: region.label } : {}),
      });
    }
    if (outputIdSet.has(rid)) {
      outputs.push(localSym);
    }
  }

  if (inputs.length + equations.length === 0) return null;
  if (outputs.length === 0) {
    const fallback =
      equations[equations.length - 1]?.symbol ??
      inputs[inputs.length - 1]?.symbol;
    if (fallback) outputs.push(fallback);
  }

  const variants: SubsystemTemplateVariant[] = [];
  for (const v of model.variants ?? []) {
    const localVarEqs: Record<string, string> = {};
    for (const [rid, scopedEq] of Object.entries(v.equations)) {
      const localSym = ridToLocal.get(rid);
      if (!localSym) continue;
      localVarEqs[localSym] = unscopeText(scopedEq);
    }
    if (Object.keys(localVarEqs).length > 0) {
      variants.push({
        id: v.id,
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
        equations: localVarEqs,
      });
    }
  }

  const suffix = ` (${prefix})`;
  const baseName = model.name.endsWith(suffix)
    ? model.name.slice(0, -suffix.length).trim()
    : model.name.trim();

  return {
    id: origin.definition,
    name: (baseName || origin.definition).slice(0, 80),
    inputs,
    equations,
    outputs,
    ...(variants.length > 0 ? { variants } : {}),
  };
}
