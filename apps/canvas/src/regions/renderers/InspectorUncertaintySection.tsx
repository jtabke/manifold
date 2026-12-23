import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Gauge,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type { Page } from "../document";
import { formatCompactNumber } from "../solverMath";
import {
  propagateUncertainty,
  solveReliableDesign,
  type InputUncertaintySpec,
  type RbdoResult,
  type UncertainGateSummary,
  type UncertaintyPropagationResult,
} from "../uncertaintyEngine";

export type UncertaintyEditableInput = {
  id: string;
  name: string;
  value: number;
  unit: string;
  isCornerOverride: boolean;
};

type NamedSymbol = { id: string; name: string };

type Props = {
  page: Page;
  editableInputs: readonly UncertaintyEditableInput[];
  resolvedEquations: readonly NamedSymbol[];
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
};

const TARGET_YIELD_PRESETS = [
  { label: "95%", value: 95 },
  { label: "99.7% (3σ)", value: 99.73 },
  { label: "99.9%", value: 99.9 },
] as const;

const DOMAIN_TAG = {
  worksheet: "MATH",
  geometry: "2D",
  transient: "ODE",
} as const;

function gateSourceRegionId(gateId: string): string | undefined {
  if (gateId.startsWith("ws:")) {
    return gateId.slice(3).split("@")[0];
  }
  return gateId.split(":")[1];
}

function formatCpk(cpk: number): string {
  if (!Number.isFinite(cpk)) return "—";
  if (cpk >= 9.95) return ">9.9";
  if (cpk <= -9.95) return "<-9.9";
  return cpk.toFixed(2);
}

function formatSignedNumber(val: number): string {
  if (!Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${formatCompactNumber(val)}`;
}

/** Compiled FOSM + Affine Uncertainty Propagation & 1-click Reliability-Based
 * Design Optimization (RBDO) section inside InspectorStudyTab. */
export function InspectorUncertaintySection({
  page,
  editableInputs,
  resolvedEquations,
  includeGeometry,
  includeTransient,
  allScenarios,
  onPreviewInputs,
  onCommitInputs,
  onHoverObject,
  onFrameObject,
}: Props) {
  const [sigmaPct, setSigmaPct] = useState(5);
  const [targetYieldPct, setTargetYieldPct] = useState<number>(99.73);
  const [objectiveId, setObjectiveId] = useState("");
  const [objectiveMode, setObjectiveMode] = useState<"min" | "max">("min");
  const [rbdoState, setRbdoState] = useState<{
    data: RbdoResult | null;
    error: string;
  } | null>(null);
  const [committedRbdo, setCommittedRbdo] = useState(false);

  const specs = useMemo<InputUncertaintySpec[]>(() => {
    const nonCorner = editableInputs.filter((i) => !i.isCornerOverride);
    const pool = (nonCorner.length > 0 ? nonCorner : editableInputs).slice(
      0,
      12,
    );
    const clampedSigma = Math.max(0.1, Math.min(50, sigmaPct));
    return pool.map((item) =>
      Math.abs(item.value) > 1e-12
        ? { id: item.id, sigmaPct: clampedSigma, distribution: "normal" }
        : {
            id: item.id,
            sigmaAbs: Math.max(0.01, clampedSigma / 100),
            distribution: "normal",
          },
    );
  }, [editableInputs, sigmaPct]);

  const propagation = useMemo<{
    data: UncertaintyPropagationResult | null;
    error: string;
  }>(() => {
    if (specs.length === 0) return { data: null, error: "" };
    try {
      const data = propagateUncertainty(page, specs, {
        targetYieldPct,
        includeGeometry,
        includeTransient,
        allScenarios,
      });
      return { data, error: "" };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [
    page,
    specs,
    targetYieldPct,
    includeGeometry,
    includeTransient,
    allScenarios,
  ]);

  const validObjectiveId =
    objectiveId && resolvedEquations.some((e) => e.id === objectiveId)
      ? objectiveId
      : "";

  const runRbdo = () => {
    try {
      const data = solveReliableDesign(page, {
        uncertainties: specs,
        targetYieldPct,
        ...(validObjectiveId
          ? { objectiveId: validObjectiveId, objectiveMode }
          : {}),
        includeGeometry,
        includeTransient,
        allScenarios,
      });
      setRbdoState({ data, error: "" });
      setCommittedRbdo(false);
    } catch (e) {
      setRbdoState({
        data: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  if (editableInputs.length === 0) {
    return (
      <div className="js-body">
        <div className="cl-empty">
          Add editable design inputs and constraints to run sub-millisecond FOSM
          + Affine uncertainty propagation and RBDO.
        </div>
      </div>
    );
  }

  const prop = propagation.data;
  const yieldTone =
    !prop || prop.gates.length === 0
      ? undefined
      : prop.overallPassPctApprox >= targetYieldPct
        ? "var(--canvas-success, #34d399)"
        : prop.overallPassPctApprox >= 85
          ? "var(--canvas-warning, #f59e0b)"
          : "var(--canvas-danger, #fb7185)";

  return (
    <div className="js-body" data-uncertainty-section="">
      {/* Controls */}
      <section className="js-section">
        <div className="ei-form-grid" style={{ gridTemplateColumns: "1fr" }}>
          <label>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
              }}
            >
              <span>Input Tolerance (±% 1σ across {specs.length} inputs)</span>
              <span
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 10.5,
                  color: "var(--canvas-text)",
                }}
              >
                ±{sigmaPct.toFixed(1)}%
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="range"
                min={0.5}
                max={20}
                step={0.5}
                value={sigmaPct}
                data-uncertainty-sigma-slider=""
                style={{ flex: 1 }}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val > 0) setSigmaPct(val);
                }}
              />
              <input
                type="number"
                min={0.1}
                max={50}
                step={0.5}
                value={sigmaPct}
                data-uncertainty-sigma-input=""
                style={{ width: 64 }}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 0.1 && val <= 50) {
                    setSigmaPct(val);
                  }
                }}
              />
            </div>
          </label>

          <label>
            Target Yield
            <div
              className="cl-corners-toggle"
              role="group"
              aria-label="Target yield percentage"
            >
              {TARGET_YIELD_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={Math.abs(targetYieldPct - preset.value) < 0.01}
                  data-uncertainty-target={preset.value}
                  onClick={() => setTargetYieldPct(preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </label>
        </div>

        {resolvedEquations.length > 0 && (
          <div className="ei-form-grid">
            <label>
              RBDO Objective
              <select
                value={validObjectiveId}
                data-rbdo-objective=""
                onChange={(e) => setObjectiveId(e.target.value)}
              >
                <option value="">Reliability Only</option>
                {resolvedEquations.map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Direction
              <div className="cl-corners-toggle" role="group">
                <button
                  type="button"
                  disabled={!validObjectiveId}
                  aria-pressed={objectiveMode === "min"}
                  onClick={() => setObjectiveMode("min")}
                >
                  Min
                </button>
                <button
                  type="button"
                  disabled={!validObjectiveId}
                  aria-pressed={objectiveMode === "max"}
                  onClick={() => setObjectiveMode("max")}
                >
                  Max
                </button>
              </div>
            </label>
          </div>
        )}

        <button
          type="button"
          className="cl-solve-btn"
          style={{ marginLeft: 0, justifyContent: "center" }}
          data-run-rbdo=""
          disabled={specs.length === 0 || (prop?.gates.length ?? 0) === 0}
          onClick={runRbdo}
        >
          <ShieldCheck size={12} /> Optimize for Reliability (RBDO)
        </button>
      </section>

      {/* Propagation Error */}
      {propagation.error && (
        <div className="js-banner" data-status="infeasible">
          <AlertTriangle size={14} />
          <div>
            <strong>Uncertainty Propagation Error</strong>
            <small>{propagation.error}</small>
          </div>
        </div>
      )}

      {/* Automatic Compiled FOSM + Affine Results */}
      {prop && (
        <section className="js-section" data-uncertainty-results="">
          {/* KPI Summary Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 6,
            }}
          >
            <div
              className="js-var-row"
              data-uncertainty-kpi="yield"
              style={{
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 2,
                border: "1px solid rgba(148, 163, 184, 0.11)",
                borderRadius: 8,
              }}
            >
              <small className="ei-hint-muted">Yield (FOSM)</small>
              <b style={{ color: yieldTone }}>
                {prop.gates.length > 0
                  ? `${prop.overallPassPctApprox.toFixed(1)}%`
                  : "—"}
              </b>
            </div>
            <div
              className="js-var-row"
              data-uncertainty-kpi="cpk"
              style={{
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 2,
                border: "1px solid rgba(148, 163, 184, 0.11)",
                borderRadius: 8,
              }}
            >
              <small className="ei-hint-muted">Min Cpk</small>
              <b>{prop.gates.length > 0 ? formatCpk(prop.minCpk) : "—"}</b>
            </div>
            <div
              className="js-var-row"
              data-uncertainty-kpi="elapsed"
              style={{
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 2,
                border: "1px solid rgba(148, 163, 184, 0.11)",
                borderRadius: 8,
              }}
            >
              <small className="ei-hint-muted">
                {prop.compiled ? "Compiled" : "FD Eval"}
              </small>
              <b>{prop.elapsedMs.toFixed(2)} ms</b>
            </div>
          </div>

          {/* Per-gate FOSM + Affine table */}
          {prop.gates.length > 0 ? (
            <>
              <div className="js-sec-head">
                <span>Gate Reliability (FOSM + Affine)</span>
                <small className="ei-hint-muted">
                  Nom ± σ · WC · Pass % · Cpk
                </small>
              </div>
              <div className="js-gate-list" data-uncertainty-gates="">
                {prop.gates.map((g) => (
                  <GateUncertaintyRow
                    key={g.id}
                    gate={g}
                    onHoverObject={onHoverObject}
                    onFrameObject={onFrameObject}
                  />
                ))}
              </div>
            </>
          ) : (
            <div className="cl-empty">
              No constraints found on this canvas. Add a requirement (e.g.{" "}
              <code>T_j &lt;= 125</code>) to evaluate gate yield, Cpk, and RBDO.
            </div>
          )}

          {/* Uncertain outputs fallback/summary when there are no gates */}
          {prop.gates.length === 0 && prop.outputs.length > 0 && (
            <>
              <div className="js-sec-head">
                <span>Propagated Outputs (FOSM + Affine)</span>
                <small className="ei-hint-muted">Nominal ± 1σ</small>
              </div>
              <div className="js-gate-list">
                {prop.outputs.slice(0, 8).map((out) => {
                  const top = out.varianceBreakdown[0];
                  return (
                    <div
                      key={out.id}
                      className="js-gate-row js-interactive-row"
                      style={{
                        flexDirection: "column",
                        alignItems: "stretch",
                        gap: 4,
                      }}
                      onMouseEnter={() => onHoverObject?.(out.id)}
                      onMouseLeave={() => onHoverObject?.(undefined)}
                      onClick={() => onFrameObject?.(out.id)}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <div className="js-gate-info">
                          <strong>{out.name}</strong>
                          <small>
                            Affine [{formatCompactNumber(out.intervalLow)},{" "}
                            {formatCompactNumber(out.intervalHigh)}]
                            {out.unit ? ` ${out.unit}` : ""}
                          </small>
                        </div>
                        <span className="js-gate-val">
                          {formatCompactNumber(out.nominal)} ±{" "}
                          {formatCompactNumber(out.sigma)}
                          {out.unit ? ` ${out.unit}` : ""}
                        </span>
                      </div>
                      {top && top.varianceSharePct > 0.5 && (
                        <VarianceDriverBar
                          inputName={top.inputName}
                          sharePct={top.varianceSharePct}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* RBDO Error */}
      {rbdoState?.error && (
        <div className="js-banner" data-status="infeasible">
          <AlertTriangle size={14} />
          <div>
            <strong>RBDO Error</strong>
            <small>{rbdoState.error}</small>
          </div>
        </div>
      )}

      {/* RBDO Optimization Result */}
      {rbdoState?.data &&
        (() => {
          const rbdoData = rbdoState.data;
          return (
            <RbdoResultCard
              data={rbdoData}
              committed={committedRbdo}
              onPreview={() =>
                onPreviewInputs("RBDO Reliable Design", rbdoData.inputs)
              }
              onCommit={() => {
                onCommitInputs(rbdoData.inputs, "RBDO Reliable Design");
                setCommittedRbdo(true);
                setTimeout(() => setCommittedRbdo(false), 1400);
              }}
              onHoverObject={onHoverObject}
              onFrameObject={onFrameObject}
            />
          );
        })()}
    </div>
  );
}

function GateUncertaintyRow({
  gate,
  onHoverObject,
  onFrameObject,
}: {
  gate: UncertainGateSummary;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
}) {
  const sourceRegionId = gateSourceRegionId(gate.id);
  const topDriver = gate.dominantDrivers[0];
  const wcNegative = gate.worstCaseMargin < 0;

  return (
    <div
      className="js-gate-row js-interactive-row"
      data-pass={gate.targetMet ? "true" : "false"}
      data-uncertainty-gate={gate.id}
      style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}
      onMouseEnter={() => onHoverObject?.(sourceRegionId)}
      onMouseLeave={() => onHoverObject?.(undefined)}
      onClick={() => sourceRegionId && onFrameObject?.(sourceRegionId)}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
        <span className="js-dom-tag" data-dom={gate.domain}>
          {DOMAIN_TAG[gate.domain]}
        </span>
        <div className="js-gate-info">
          <strong title={gate.label}>{gate.label}</strong>
          <small>
            Nom {formatSignedNumber(gate.nominalMargin)} ±{" "}
            {formatCompactNumber(gate.marginSigma)} ·{" "}
            <span
              style={{
                color: wcNegative
                  ? "var(--canvas-warning, #f59e0b)"
                  : undefined,
              }}
            >
              WC {formatSignedNumber(gate.worstCaseMargin)}
            </span>
          </small>
        </div>
        <span className="js-gate-val">
          {gate.passPct.toFixed(1)}% · Cpk {formatCpk(gate.cpk)}
        </span>
      </div>
      {topDriver && topDriver.varianceSharePct > 0.5 && (
        <VarianceDriverBar
          inputName={topDriver.inputName}
          sharePct={topDriver.varianceSharePct}
        />
      )}
    </div>
  );
}

function VarianceDriverBar({
  inputName,
  sharePct,
}: {
  inputName: string;
  sharePct: number;
}) {
  const clamped = Math.max(0, Math.min(100, sharePct));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <small
        className="ei-hint-muted"
        style={{
          fontSize: 9.5,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          maxWidth: 130,
        }}
        title={`Top variance driver: ${inputName} (${clamped.toFixed(1)}%)`}
      >
        Driver: {inputName} ({clamped.toFixed(0)}%)
      </small>
      <div
        style={{
          flex: 1,
          height: 4,
          borderRadius: 999,
          background: "rgba(148, 163, 184, 0.14)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${clamped}%`,
            borderRadius: 999,
            background: "var(--canvas-accent, #38bdf8)",
          }}
        />
      </div>
    </div>
  );
}

function RbdoResultCard({
  data,
  committed,
  onPreview,
  onCommit,
  onHoverObject,
  onFrameObject,
}: {
  data: RbdoResult;
  committed: boolean;
  onPreview: () => void;
  onCommit: () => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
}) {
  const bannerStatus =
    data.status === "already-reliable"
      ? "already-feasible"
      : data.status === "solved"
        ? "solved"
        : data.status;

  const hasObjective =
    data.objectiveBefore !== undefined && data.objectiveAfter !== undefined;

  const movedChanges = data.changes.filter(
    (c) =>
      Math.abs(c.deltaPct) > 0.05 ||
      Math.abs(c.afterValue - c.beforeValue) > 1e-9,
  );

  return (
    <section className="js-section" data-rbdo-results="">
      <div className="js-banner" data-status={bannerStatus}>
        {data.status === "proven-infeasible" ||
        data.status === "no-solution-found" ? (
          <AlertTriangle size={15} />
        ) : data.status === "already-reliable" ? (
          <CheckCircle2 size={15} />
        ) : (
          <Sparkles size={15} />
        )}
        <div>
          <strong>
            {data.status === "already-reliable"
              ? "Design Already Meets Reliability Target"
              : data.status === "solved"
                ? `RBDO Converged (${data.targetZ.toFixed(2)}σ)`
                : data.status === "proven-infeasible"
                  ? "RBDO Proven Infeasible (No Adjustable Design Variables)"
                  : "RBDO Could Not Find a Reliable Solution"}
          </strong>
          <small>
            Yield: {data.before.overallPassPctApprox.toFixed(1)}% →{" "}
            {data.after.overallPassPctApprox.toFixed(1)}% · Cpk:{" "}
            {formatCpk(data.before.minCpk)} → {formatCpk(data.after.minCpk)} ·{" "}
            {data.elapsedMs.toFixed(1)} ms
          </small>
        </div>
      </div>

      {/* Before -> After summary + Empirical MC Verification */}
      <div className="js-var-list">
        <div className="js-var-row" data-rbdo-mc="">
          <Gauge size={12} style={{ color: "var(--canvas-accent)" }} />
          <strong>Empirical MC Verification</strong>
          <span className="js-var-vals">
            <b>{data.monteCarlo.empiricalYieldPct.toFixed(1)}%</b> (
            {data.monteCarlo.passCount}/{data.monteCarlo.samples})
          </span>
        </div>

        {hasObjective && (
          <div className="js-var-row" data-rbdo-objective-delta="">
            <strong>Objective</strong>
            <span className="js-var-vals">
              {formatCompactNumber(data.objectiveBefore!)} →{" "}
              <b>
                {formatCompactNumber(data.objectiveAfter!)}
                {data.objectiveUnit ? ` ${data.objectiveUnit}` : ""}
              </b>
            </span>
            {data.objectiveDeltaPct !== undefined && (
              <em className="js-var-delta">
                {data.objectiveDeltaPct >= 0 ? "+" : ""}
                {data.objectiveDeltaPct.toFixed(1)}%
              </em>
            )}
          </div>
        )}

        {movedChanges.slice(0, 6).map((ch) => (
          <div
            key={ch.id}
            className="js-var-row js-interactive-row"
            onMouseEnter={() => onHoverObject?.(ch.id)}
            onMouseLeave={() => onHoverObject?.(undefined)}
            onClick={() => onFrameObject?.(ch.id)}
          >
            <strong>{ch.name}</strong>
            <span className="js-var-vals">
              {formatCompactNumber(ch.displayBefore)} →{" "}
              <b>
                {formatCompactNumber(ch.displayAfter)}
                {ch.unit ? ` ${ch.unit}` : ""}
              </b>
            </span>
            <em
              className="js-var-delta"
              {...(ch.atBound ? { "data-bound": ch.atBound } : {})}
            >
              {ch.deltaPct >= 0 ? "+" : ""}
              {ch.deltaPct.toFixed(1)}%
            </em>
          </div>
        ))}

        <div
          className="js-var-row"
          style={{ justifyContent: "flex-end", gap: 6 }}
        >
          <button
            type="button"
            className="cl-try-btn"
            data-rbdo-preview=""
            onClick={onPreview}
          >
            Preview
          </button>
          <button
            type="button"
            className="cl-solve-btn"
            data-rbdo-commit=""
            onClick={onCommit}
          >
            {committed ? (
              <>
                <Check size={12} /> Committed
              </>
            ) : (
              <>
                <Zap size={12} /> Commit Design
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
