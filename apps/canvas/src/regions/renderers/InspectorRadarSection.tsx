import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Radar,
  Target,
  Zap,
} from "lucide-react";
import {
  analyzeBreakthroughRadar,
  type BreakthroughRadarResult,
  type ConstraintShadowPrice,
  type TechnologyLeverShadowPrice,
} from "../breakthroughRadar";
import type { Page } from "../document";
import { formatCompactNumber } from "../solverMath";

type NamedSymbol = { id: string; name: string };

type Props = {
  page: Page;
  resolvedEquations: readonly NamedSymbol[];
  editableInputCount: number;
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
};

const DOMAIN_TAG: Record<string, string> = {
  worksheet: "MATH",
  geometry: "2D",
  transient: "ODE",
};

function gateSourceRegionId(gateId: string): string | undefined {
  if (gateId.startsWith("ws:")) {
    return gateId.slice(3).split("@")[0];
  }
  return gateId.split(":")[1];
}

function unitSuffix(unit: string): string {
  return unit && unit !== "1" ? ` ${unit}` : "";
}

/** Shadow-Price Breakthrough Radar section inside InspectorStudyTab.
 * Computes KKT Constraint Shadow Prices (lambda_i, system tax %) and
 * Technology Lever Shadow Prices (elasticity, +10% breakthrough effect). */
export function InspectorRadarSection({
  page,
  resolvedEquations,
  editableInputCount,
  includeGeometry,
  includeTransient,
  allScenarios,
  onPreviewInputs,
  onCommitInputs,
  onHoverObject,
  onFrameObject,
}: Props) {
  const [objectiveId, setObjectiveId] = useState("");
  const [objectiveMode, setObjectiveMode] = useState<"min" | "max">("min");
  const [radarState, setRadarState] = useState<{
    data: BreakthroughRadarResult | null;
    error: string;
  } | null>(null);
  const [committedRadar, setCommittedRadar] = useState(false);

  useEffect(() => {
    if (
      resolvedEquations.length >= 1 &&
      (!objectiveId || !resolvedEquations.some((e) => e.id === objectiveId))
    ) {
      setObjectiveId(resolvedEquations[0].id);
    }
  }, [resolvedEquations, objectiveId]);

  const runRadar = () => {
    try {
      const data = analyzeBreakthroughRadar(page, {
        objective: objectiveId,
        objectiveMode,
        includeGeometry,
        includeTransient,
        allScenarios,
      });
      setRadarState({ data, error: "" });
      setCommittedRadar(false);
    } catch (e) {
      setRadarState({
        data: null,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  if (resolvedEquations.length === 0 || editableInputCount === 0) {
    return (
      <div className="js-body">
        <div className="cl-empty">
          Add at least 1 editable input and 1 resolved equation to run the
          Breakthrough Radar shadow-price analysis.
        </div>
      </div>
    );
  }

  return (
    <div className="js-body" data-radar-section="">
      <section className="js-section">
        <div className="ei-form-grid">
          <label>
            Objective
            <select
              value={objectiveId}
              data-radar-objective=""
              onChange={(e) => setObjectiveId(e.target.value)}
            >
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
                aria-pressed={objectiveMode === "min"}
                data-radar-mode="min"
                onClick={() => setObjectiveMode("min")}
              >
                Min
              </button>
              <button
                type="button"
                aria-pressed={objectiveMode === "max"}
                data-radar-mode="max"
                onClick={() => setObjectiveMode("max")}
              >
                Max
              </button>
            </div>
          </label>
        </div>

        <button
          type="button"
          className="cl-solve-btn"
          style={{ marginLeft: 0, justifyContent: "center" }}
          data-run-radar=""
          disabled={!objectiveId}
          onClick={runRadar}
        >
          <Radar size={12} /> Run Breakthrough Radar
        </button>
      </section>

      {radarState?.error && (
        <div className="js-banner" data-status="infeasible">
          <AlertTriangle size={14} />
          <div>
            <strong>Breakthrough Radar Error</strong>
            <small>{radarState.error}</small>
          </div>
        </div>
      )}

      {radarState?.data &&
        (() => {
          const radarData = radarState.data;
          return (
            <RadarResultsView
              data={radarData}
              committed={committedRadar}
              onPreview={() =>
                onPreviewInputs(
                  "Breakthrough Radar Optimum",
                  radarData.optimalInputs,
                )
              }
              onCommit={() => {
                onCommitInputs(
                  radarData.optimalInputs,
                  "Breakthrough Radar Optimum",
                );
                setCommittedRadar(true);
                setTimeout(() => setCommittedRadar(false), 1400);
              }}
              onHoverObject={onHoverObject}
              onFrameObject={onFrameObject}
            />
          );
        })()}
    </div>
  );
}

function RadarResultsView({
  data,
  committed,
  onPreview,
  onCommit,
  onHoverObject,
  onFrameObject,
}: {
  data: BreakthroughRadarResult;
  committed: boolean;
  onPreview: () => void;
  onCommit: () => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
}) {
  const objUnitStr = unitSuffix(data.objectiveUnit);
  const objDeltaPct =
    Math.abs(data.baselineObjective) > 1e-12
      ? ((data.optimalObjective - data.baselineObjective) /
          Math.abs(data.baselineObjective)) *
        100
      : null;

  const maxTaxPct = Math.max(
    1,
    ...data.constraintShadowPrices.map((c) => c.normalizedTaxPct),
  );
  const maxAbsElast = Math.max(
    0.01,
    ...data.technologyLevers.map((t) => Math.abs(t.elasticity)),
  );
  const actionVerb = data.objectiveMode === "min" ? "saves" : "gains";

  return (
    <section className="js-section" data-radar-results="">
      {/* Optimal point banner */}
      <div
        className="js-banner"
        data-status={data.feasible ? "solved" : "infeasible"}
      >
        {data.feasible ? (
          <CheckCircle2 size={15} />
        ) : (
          <AlertTriangle size={15} />
        )}
        <div>
          <strong>
            {data.objectiveName}: {formatCompactNumber(data.baselineObjective)}{" "}
            → {formatCompactNumber(data.optimalObjective)}
            {objUnitStr}
          </strong>
          <small>
            {data.feasible ? "Feasible KKT optimum" : "Infeasible at optimum"}
            {objDeltaPct !== null
              ? ` · ${objDeltaPct >= 0 ? "+" : ""}${objDeltaPct.toFixed(1)}%`
              : ""}
          </small>
        </div>
      </div>

      {/* Top Bottleneck Callout */}
      <div className="js-bt-row" data-radar-bottleneck="">
        <div className="js-bt-text">
          <strong>
            <Target size={12} /> Top Bottleneck
          </strong>
          <small>{data.topBottleneck}</small>
        </div>
      </div>

      {/* Preview / Commit Optimal Point */}
      {Object.keys(data.optimalInputs).length > 0 && (
        <div className="js-var-list">
          <div
            className="js-var-row"
            style={{ justifyContent: "space-between", gap: 6 }}
          >
            <strong style={{ fontSize: 11 }}>Optimal Design Point</strong>
            <div style={{ display: "inline-flex", gap: 6 }}>
              <button
                type="button"
                className="cl-try-btn"
                data-radar-preview=""
                onClick={onPreview}
              >
                Preview
              </button>
              <button
                type="button"
                className="cl-solve-btn"
                data-radar-commit=""
                onClick={onCommit}
              >
                {committed ? (
                  <>
                    <Check size={12} /> Committed
                  </>
                ) : (
                  <>
                    <Zap size={12} /> Commit
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ranked Constraint Shadow Prices */}
      <div className="js-sec-head">
        <span>Constraint Shadow Prices (λᵢ)</span>
        <small className="ei-hint-muted">Tax % · +10% Relax</small>
      </div>
      {data.constraintShadowPrices.length > 0 ? (
        <div className="js-gate-list" data-radar-constraints="">
          {data.constraintShadowPrices.map((c) => (
            <ConstraintShadowRow
              key={c.gateId}
              item={c}
              maxTaxPct={maxTaxPct}
              objectiveUnit={data.objectiveUnit}
              optimalObjective={data.optimalObjective}
              actionVerb={actionVerb}
              onHoverObject={onHoverObject}
              onFrameObject={onFrameObject}
            />
          ))}
        </div>
      ) : (
        <div className="cl-empty">
          No active or slack constraints found for this objective.
        </div>
      )}

      {/* Ranked Technology Lever Shadow Prices */}
      <div className="js-sec-head" style={{ marginTop: 2 }}>
        <span>Technology Lever Shadow Prices</span>
        <small className="ei-hint-muted">Elasticity · +10% Breakthrough</small>
      </div>
      {data.technologyLevers.length > 0 ? (
        <div className="js-gate-list" data-radar-levers="">
          {data.technologyLevers.map((t) => (
            <TechLeverRow
              key={t.parameterId}
              item={t}
              maxAbsElast={maxAbsElast}
              objectiveUnit={data.objectiveUnit}
              optimalObjective={data.optimalObjective}
              actionVerb={actionVerb}
              onHoverObject={onHoverObject}
              onFrameObject={onFrameObject}
            />
          ))}
        </div>
      ) : (
        <div className="cl-empty">
          No fixed upstream physical constants or technology assumptions found
          outside the design variables.
        </div>
      )}
    </section>
  );
}

function ConstraintShadowRow({
  item,
  maxTaxPct,
  objectiveUnit,
  optimalObjective,
  actionVerb,
  onHoverObject,
  onFrameObject,
}: {
  item: ConstraintShadowPrice;
  maxTaxPct: number;
  objectiveUnit: string;
  optimalObjective: number;
  actionVerb: string;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
}) {
  const sourceRegionId = gateSourceRegionId(item.gateId);
  const objUnitStr = unitSuffix(objectiveUnit);
  const relaxPct =
    Math.abs(optimalObjective) > 1e-12
      ? (item.improvementFor10PctRelaxation / Math.abs(optimalObjective)) * 100
      : null;
  const barWidth =
    item.normalizedTaxPct > 0
      ? Math.max(4, Math.min(100, (item.normalizedTaxPct / maxTaxPct) * 100))
      : 0;

  return (
    <div
      className="js-gate-row js-interactive-row"
      data-pass={item.margin >= -1e-9 ? "true" : "false"}
      data-radar-constraint={item.gateId}
      title={item.summary}
      style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}
      onMouseEnter={() => onHoverObject?.(sourceRegionId)}
      onMouseLeave={() => onHoverObject?.(undefined)}
      onClick={() => sourceRegionId && onFrameObject?.(sourceRegionId)}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span className="js-dom-tag" data-dom={item.domain}>
          {DOMAIN_TAG[item.domain] ?? item.domain.toUpperCase()}
        </span>
        <div className="js-gate-info">
          <strong>{item.label}</strong>
          <small>
            {item.active && item.shadowPrice > 0
              ? `λ = ${formatCompactNumber(item.shadowPrice)} · +10% relax ${actionVerb} ${formatCompactNumber(item.improvementFor10PctRelaxation)}${objUnitStr}${relaxPct !== null ? ` (${relaxPct.toFixed(1)}%)` : ""}`
              : `Margin ${item.margin >= 0 ? "+" : ""}${formatCompactNumber(item.margin)}${unitSuffix(item.unit)} · λ = 0`}
          </small>
        </div>
        <span
          style={{
            flex: "none",
            fontSize: 8.5,
            fontWeight: 700,
            letterSpacing: "0.04em",
            padding: "2px 6px",
            borderRadius: 999,
            color: item.active
              ? "var(--canvas-warning, #f59e0b)"
              : "var(--canvas-muted, #94a3b8)",
            background: item.active
              ? "rgba(245, 158, 11, 0.14)"
              : "rgba(148, 163, 184, 0.12)",
          }}
        >
          {item.active ? "ACTIVE" : "SLACK"}
        </span>
        <span className="js-gate-val">
          {item.normalizedTaxPct > 0
            ? `${item.normalizedTaxPct.toFixed(1)}%`
            : "0%"}
        </span>
      </div>
      {barWidth > 0 && (
        <div
          style={{
            height: 4,
            borderRadius: 999,
            background: "rgba(148, 163, 184, 0.14)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${barWidth}%`,
              borderRadius: 999,
              background: "var(--canvas-warning, #f59e0b)",
            }}
          />
        </div>
      )}
    </div>
  );
}

function TechLeverRow({
  item,
  maxAbsElast,
  objectiveUnit,
  optimalObjective,
  actionVerb,
  onHoverObject,
  onFrameObject,
}: {
  item: TechnologyLeverShadowPrice;
  maxAbsElast: number;
  objectiveUnit: string;
  optimalObjective: number;
  actionVerb: string;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
}) {
  const objUnitStr = unitSuffix(objectiveUnit);
  const btPct =
    Math.abs(optimalObjective) > 1e-12
      ? (item.improvementFor10PctBreakthrough / Math.abs(optimalObjective)) *
        100
      : null;
  const barWidth =
    Math.abs(item.elasticity) > 1e-6
      ? Math.max(
          4,
          Math.min(100, (Math.abs(item.elasticity) / maxAbsElast) * 100),
        )
      : 0;

  return (
    <div
      className="js-gate-row js-interactive-row"
      data-radar-lever={item.parameterId}
      title={item.summary}
      style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}
      onMouseEnter={() => onHoverObject?.(item.parameterId)}
      onMouseLeave={() => onHoverObject?.(undefined)}
      onClick={() => onFrameObject?.(item.parameterId)}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <div className="js-gate-info">
          <strong>
            {item.name} = {formatCompactNumber(item.currentValue)}
            {unitSuffix(item.unit)}
          </strong>
          <small>
            +10% breakthrough {actionVerb}{" "}
            {formatCompactNumber(item.improvementFor10PctBreakthrough)}
            {objUnitStr}
            {btPct !== null ? ` (${btPct.toFixed(1)}%)` : ""}
          </small>
        </div>
        <span className="js-gate-val">
          e = {item.elasticity >= 0 ? "+" : ""}
          {item.elasticity.toFixed(2)}
        </span>
      </div>
      {barWidth > 0 && (
        <div
          style={{
            height: 4,
            borderRadius: 999,
            background: "rgba(148, 163, 184, 0.14)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${barWidth}%`,
              borderRadius: 999,
              background: "var(--canvas-accent, #38bdf8)",
            }}
          />
        </div>
      )}
    </div>
  );
}
