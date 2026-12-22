import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  GitBranch,
  Layers,
  Play,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import type { Page } from "../document";
import { canVaryInput } from "../exploration";
import { responseQuantity } from "../responsePlot";
import { formatCompactNumber } from "../solverMath";
import {
  runUnifiedStudy,
  type UnifiedBodeCoeff,
  type UnifiedBodeResult,
  type UnifiedParetoCandidate,
  type UnifiedParetoResult,
  type UnifiedVariantsResult,
  type UnifiedYieldResult,
} from "../unifiedStudy";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";

type StudyMode = "pareto" | "yield" | "variants" | "bode";

type Props = {
  page: Page;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
  onHoverObject?: (id?: string) => void;
  onFrameObject?: (id: string) => void;
};

const DOMAIN_TAG = {
  worksheet: "MATH",
  geometry: "2D",
  transient: "ODE",
} as const;

/** Unified Study Studio Tab inside EngineeringInspectorDock.
 * Runs Pareto Frontier, Monte Carlo Yield & Cpk, and Polymorphic Variant Sweep
 * on demand via `runUnifiedStudy(page, ...)`. */
export function InspectorStudyTab({
  page,
  onPreviewInputs,
  onCommitInputs,
  onHoverObject,
  onFrameObject,
}: Props) {
  const [mode, setMode] = useState<StudyMode>("pareto");
  const hasMultipleCorners = page.contexts.length > 1;
  const [includeGeometry, setIncludeGeometry] = useState(true);
  const [includeTransient, setIncludeTransient] = useState(true);
  const [allScenarios, setAllScenarios] = useState(true);

  const proj = useMemo(() => project(page), [page]);

  const cornerOverrides = useMemo(() => {
    const set = new Set<string>();
    for (const ctx of page.contexts) {
      if (ctx.id === "original") continue;
      for (const k of Object.keys(ctx.overrides)) set.add(k);
    }
    return set;
  }, [page.contexts]);

  const editableInputs = useMemo(() => {
    return page.regions
      .filter((r) => canVaryInput(page, proj, r.id))
      .map((r) => {
        const st = proj.statements.get(r.id);
        const q = responseQuantity(proj, r.id);
        const u = st && q ? worksheetInputUnit(st, q) : null;
        return {
          id: r.id,
          name: st?.name || r.id,
          value: q?.value ?? 0,
          unit: u && u.label && u.label !== "1" ? u.label : "",
          fromBase: u?.fromBase ?? ((x: number) => x),
          isCornerOverride: cornerOverrides.has(r.id),
        };
      })
      .filter((item) => Number.isFinite(item.value));
  }, [page, proj, cornerOverrides]);

  const resolvedEquations = useMemo(() => {
    return page.regions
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
      }));
  }, [page, proj]);

  // --- Pareto State ---
  const [objAId, setObjAId] = useState("");
  const [objAMode, setObjAMode] = useState<"min" | "max">("min");
  const [objBId, setObjBId] = useState("");
  const [objBMode, setObjBMode] = useState<"min" | "max">("max");
  const [paretoSpanPct, setParetoSpanPct] = useState(50);
  const [paretoBudget, setParetoBudget] = useState(192);
  const [selectedInputIds, setSelectedInputIds] = useState<string[]>([]);
  const [paretoState, setParetoState] = useState<{
    data: UnifiedParetoResult | null;
    error: string;
  } | null>(null);
  const [pickedCandidate, setPickedCandidate] =
    useState<UnifiedParetoCandidate | null>(null);
  const [committedPareto, setCommittedPareto] = useState(false);

  // --- Yield State ---
  const [sigmaPct, setSigmaPct] = useState(5);
  const [yieldSamples, setYieldSamples] = useState(500);
  const [yieldState, setYieldState] = useState<{
    data: UnifiedYieldResult | null;
    error: string;
  } | null>(null);

  // --- Variant Sweep State ---
  const [variantObjId, setVariantObjId] = useState("");
  const [variantObjMode, setVariantObjMode] = useState<"min" | "max">("min");
  const [variantsState, setVariantsState] = useState<{
    data: UnifiedVariantsResult | null;
    error: string;
  } | null>(null);

  // --- Bode Magnitude/Phase & Stability Margin State ---
  const [bodeNumText, setBodeNumText] = useState("1000");
  const [bodeDenText, setBodeDenText] = useState("0.01, 1.2, 20, 100");
  const [bodeFMinText, setBodeFMinText] = useState("0.1");
  const [bodeFMaxText, setBodeFMaxText] = useState("1000");
  const [bodePoints, setBodePoints] = useState(200);
  const [bodeState, setBodeState] = useState<{
    data: UnifiedBodeResult | null;
    error: string;
  } | null>(null);

  const variantModelCount = useMemo(
    () =>
      (page.models ?? []).filter(
        (m) => Array.isArray(m.variants) && m.variants.length > 0,
      ).length,
    [page.models],
  );

  // Initialize sensible defaults for objectives and inputs
  useEffect(() => {
    if (
      resolvedEquations.length >= 1 &&
      (!objAId || !resolvedEquations.some((e) => e.id === objAId))
    ) {
      setObjAId(resolvedEquations[0].id);
    }
    if (
      resolvedEquations.length >= 2 &&
      (!objBId ||
        objBId === objAId ||
        !resolvedEquations.some((e) => e.id === objBId))
    ) {
      const alt = resolvedEquations.find((e) => e.id !== objAId);
      if (alt) setObjBId(alt.id);
    }
  }, [resolvedEquations, objAId, objBId]);

  useEffect(() => {
    setSelectedInputIds((prev) => {
      const valid = prev.filter((id) =>
        editableInputs.some((i) => i.id === id),
      );
      if (valid.length > 0) return valid;
      const nonCorner = editableInputs.filter((i) => !i.isCornerOverride);
      const pool = nonCorner.length > 0 ? nonCorner : editableInputs;
      return pool.slice(0, 4).map((i) => i.id);
    });
  }, [editableInputs]);

  const toggleInput = (id: string) => {
    setSelectedInputIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 12
          ? [...prev, id]
          : prev,
    );
  };

  const runPareto = () => {
    try {
      const frac = Math.max(0.05, Math.min(0.95, paretoSpanPct / 100));
      const activeIds =
        selectedInputIds.length > 0
          ? selectedInputIds
          : editableInputs.slice(0, 4).map((i) => i.id);
      const inputs = activeIds
        .map((id) => editableInputs.find((e) => e.id === id))
        .filter((e): e is NonNullable<typeof e> => !!e)
        .map((e) => {
          const v = e.value;
          if (Math.abs(v) <= 1e-12) return { id: e.id, low: -10, high: 10 };
          const delta = Math.abs(v) * frac;
          const lo = v > 0 ? Math.max(v * 0.05, v - delta) : v - delta;
          const hi = v + delta;
          return { id: e.id, low: Math.min(lo, hi), high: Math.max(lo, hi) };
        });
      const res = runUnifiedStudy(page, {
        pareto: {
          inputs,
          objectives: [
            { id: objAId, mode: objAMode },
            { id: objBId, mode: objBMode },
          ],
          budget: paretoBudget,
          includeGeometry,
          includeTransient,
          allScenarios: hasMultipleCorners && allScenarios,
        },
      });
      const pData = res.pareto ?? null;
      setParetoState({ data: pData, error: "" });
      setPickedCandidate(pData?.knee ?? pData?.frontier[0] ?? null);
    } catch (e) {
      setParetoState({ data: null, error: (e as Error).message });
      setPickedCandidate(null);
    }
  };

  const runYield = () => {
    try {
      const nonCorner = editableInputs.filter((i) => !i.isCornerOverride);
      const pool = (nonCorner.length > 0 ? nonCorner : editableInputs).slice(
        0,
        12,
      );
      const distributions = pool.map((item) =>
        Math.abs(item.value) > 1e-12
          ? { input: item.id, sigmaPct }
          : { input: item.id, sigmaAbs: 0.5 },
      );
      const res = runUnifiedStudy(page, {
        yield: {
          distributions,
          samples: yieldSamples,
          includeGeometry,
          includeTransient,
          allScenarios: hasMultipleCorners && allScenarios,
        },
      });
      setYieldState({ data: res.yield ?? null, error: "" });
    } catch (e) {
      setYieldState({ data: null, error: (e as Error).message });
    }
  };

  const runVariants = () => {
    try {
      const validObj =
        variantObjId && resolvedEquations.some((e) => e.id === variantObjId)
          ? variantObjId
          : undefined;
      const res = runUnifiedStudy(page, {
        variants: {
          ...(validObj
            ? { objective: validObj, objectiveMode: variantObjMode }
            : {}),
          includeGeometry,
          includeTransient,
          allScenarios: hasMultipleCorners && allScenarios,
        },
      });
      setVariantsState({ data: res.variants ?? null, error: "" });
    } catch (e) {
      setVariantsState({ data: null, error: (e as Error).message });
    }
  };

  const runBode = () => {
    try {
      const numerator = parseBodeCoeffList(bodeNumText, "Numerator");
      const denominator = parseBodeCoeffList(bodeDenText, "Denominator");
      const fMinHz = Number(bodeFMinText.trim());
      const fMaxHz = Number(bodeFMaxText.trim());
      if (!Number.isFinite(fMinHz) || fMinHz <= 0) {
        throw new Error("fMinHz must be a positive finite frequency.");
      }
      if (!Number.isFinite(fMaxHz) || fMaxHz <= fMinHz) {
        throw new Error("fMaxHz must be greater than fMinHz.");
      }
      const res = runUnifiedStudy(page, {
        bode: {
          numerator,
          denominator,
          fMinHz,
          fMaxHz,
          points: bodePoints,
        },
      });
      setBodeState({ data: res.bode ?? null, error: "" });
    } catch (e) {
      setBodeState({ data: null, error: (e as Error).message });
    }
  };

  const selectParetoCandidate = (
    cand: UnifiedParetoCandidate,
    label: string,
  ) => {
    setPickedCandidate(cand);
    onPreviewInputs(`Pareto ${label}`, cand.inputs);
  };

  return (
    <div className="ei-scroll" data-inspector-study="">
      {/* Sub-mode switcher */}
      <div className="js-scope-bar" role="tablist" aria-label="Study mode">
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={mode === "pareto"}
          data-study-mode="pareto"
          onClick={() => setMode("pareto")}
        >
          <BarChart3 size={11} /> Pareto
        </button>
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={mode === "yield"}
          data-study-mode="yield"
          onClick={() => setMode("yield")}
        >
          <Activity size={11} /> Yield &amp; Cpk
        </button>
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={mode === "variants"}
          data-study-mode="variants"
          onClick={() => setMode("variants")}
        >
          <GitBranch size={11} /> Variants
          {variantModelCount > 0 ? ` (${variantModelCount})` : ""}
        </button>
        <button
          type="button"
          className="js-scope-pill"
          aria-pressed={mode === "bode"}
          data-study-mode="bode"
          onClick={() => setMode("bode")}
        >
          <TrendingUp size={11} /> Bode
        </button>
      </div>

      {/* Domain gate scope */}
      {mode !== "bode" && (
        <div className="js-scope-bar" style={{ marginTop: 4 }}>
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
      )}

      {/* ==================== PARETO FRONTIER ==================== */}
      {mode === "pareto" && (
        <div className="js-body">
          {resolvedEquations.length < 2 || editableInputs.length < 1 ? (
            <div className="cl-empty">
              Add at least 1 editable input and 2 resolved equations to explore
              a multi-objective Pareto frontier.
            </div>
          ) : (
            <>
              <section className="js-section">
                <div className="ei-form-grid">
                  <label>
                    Objective X
                    <select
                      value={objAId}
                      data-pareto-obj-a=""
                      onChange={(e) => setObjAId(e.target.value)}
                    >
                      {resolvedEquations.map((eq) => (
                        <option key={eq.id} value={eq.id}>
                          {eq.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Direction X
                    <div className="cl-corners-toggle" role="group">
                      <button
                        type="button"
                        aria-pressed={objAMode === "min"}
                        data-pareto-mode-a="min"
                        onClick={() => setObjAMode("min")}
                      >
                        Min
                      </button>
                      <button
                        type="button"
                        aria-pressed={objAMode === "max"}
                        data-pareto-mode-a="max"
                        onClick={() => setObjAMode("max")}
                      >
                        Max
                      </button>
                    </div>
                  </label>
                  <label>
                    Objective Y
                    <select
                      value={objBId}
                      data-pareto-obj-b=""
                      onChange={(e) => setObjBId(e.target.value)}
                    >
                      {resolvedEquations.map((eq) => (
                        <option key={eq.id} value={eq.id}>
                          {eq.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Direction Y
                    <div className="cl-corners-toggle" role="group">
                      <button
                        type="button"
                        aria-pressed={objBMode === "min"}
                        data-pareto-mode-b="min"
                        onClick={() => setObjBMode("min")}
                      >
                        Min
                      </button>
                      <button
                        type="button"
                        aria-pressed={objBMode === "max"}
                        data-pareto-mode-b="max"
                        onClick={() => setObjBMode("max")}
                      >
                        Max
                      </button>
                    </div>
                  </label>
                  <label>
                    Sweep Span
                    <select
                      value={paretoSpanPct}
                      onChange={(e) => setParetoSpanPct(Number(e.target.value))}
                    >
                      {[25, 40, 50, 75].map((pct) => (
                        <option key={pct} value={pct}>
                          ±{pct}%
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    QMC Samples
                    <select
                      value={paretoBudget}
                      onChange={(e) => setParetoBudget(Number(e.target.value))}
                    >
                      {[64, 128, 192, 320, 512].map((b) => (
                        <option key={b} value={b}>
                          {b} pts
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="js-sec-head" style={{ marginTop: 2 }}>
                  <span>Decision Inputs ({selectedInputIds.length})</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {editableInputs.slice(0, 10).map((inp) => {
                    const active = selectedInputIds.includes(inp.id);
                    return (
                      <button
                        key={inp.id}
                        type="button"
                        className="js-scope-pill"
                        style={{ flex: "0 0 auto", padding: "3px 8px" }}
                        aria-pressed={active}
                        onMouseEnter={() => onHoverObject?.(inp.id)}
                        onMouseLeave={() => onHoverObject?.(undefined)}
                        onClick={() => toggleInput(inp.id)}
                      >
                        {inp.name}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="cl-solve-btn"
                  style={{ marginLeft: 0, justifyContent: "center" }}
                  data-run-pareto=""
                  disabled={
                    !objAId ||
                    !objBId ||
                    objAId === objBId ||
                    selectedInputIds.length === 0
                  }
                  onClick={runPareto}
                >
                  <Play size={12} /> Run Pareto Frontier Study
                </button>
              </section>

              {paretoState?.error && (
                <div className="js-banner" data-status="infeasible">
                  <AlertTriangle size={14} />
                  <div>
                    <strong>Pareto Error</strong>
                    <small>{paretoState.error}</small>
                  </div>
                </div>
              )}

              {paretoState?.data && (
                <ParetoResultsView
                  data={paretoState.data}
                  picked={pickedCandidate}
                  committed={committedPareto}
                  onSelect={selectParetoCandidate}
                  onCommit={(cand) => {
                    onCommitInputs(cand.inputs, "Pareto Frontier Design");
                    setCommittedPareto(true);
                    setTimeout(() => setCommittedPareto(false), 1200);
                  }}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== MONTE CARLO YIELD & CPK ==================== */}
      {mode === "yield" && (
        <div className="js-body">
          {editableInputs.length < 1 ? (
            <div className="cl-empty">
              Add editable design inputs and constraints to run Monte Carlo
              yield &amp; Cpk analysis.
            </div>
          ) : (
            <>
              <section className="js-section">
                <div className="ei-form-grid">
                  <label>
                    Input Tolerance (1σ)
                    <select
                      value={sigmaPct}
                      data-yield-sigma=""
                      onChange={(e) => setSigmaPct(Number(e.target.value))}
                    >
                      {[1, 2, 3, 5, 8, 10, 15].map((pct) => (
                        <option key={pct} value={pct}>
                          ±{pct}%
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Monte Carlo Draws
                    <select
                      value={yieldSamples}
                      data-yield-samples=""
                      onChange={(e) => setYieldSamples(Number(e.target.value))}
                    >
                      {[100, 250, 500, 1000, 2000].map((n) => (
                        <option key={n} value={n}>
                          {n} draws
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <button
                  type="button"
                  className="cl-solve-btn"
                  style={{ marginLeft: 0, justifyContent: "center" }}
                  data-run-yield=""
                  onClick={runYield}
                >
                  <Activity size={12} /> Run Monte Carlo Yield
                </button>
              </section>

              {yieldState?.error && (
                <div className="js-banner" data-status="infeasible">
                  <AlertTriangle size={14} />
                  <div>
                    <strong>Yield Study Error</strong>
                    <small>{yieldState.error}</small>
                  </div>
                </div>
              )}

              {yieldState?.data && (
                <section className="js-section" data-yield-results="">
                  <div
                    className="js-banner"
                    data-status={
                      yieldState.data.yieldPct >= 95
                        ? "already-feasible"
                        : yieldState.data.yieldPct >= 75
                          ? "solved"
                          : "infeasible"
                    }
                  >
                    {yieldState.data.yieldPct >= 95 ? (
                      <CheckCircle2 size={15} />
                    ) : (
                      <AlertTriangle size={15} />
                    )}
                    <div>
                      <strong>
                        Yield {yieldState.data.yieldPct.toFixed(1)}% (
                        {yieldState.data.passCount}/{yieldState.data.samples}{" "}
                        pass)
                      </strong>
                      <small>
                        Cpk:{" "}
                        {yieldState.data.cpk !== null
                          ? yieldState.data.cpk.toFixed(2)
                          : "—"}
                        {yieldState.data.limitingGateId
                          ? ` · Limiting: ${
                              yieldState.data.gates.find(
                                (g) => g.id === yieldState.data!.limitingGateId,
                              )?.label ?? yieldState.data.limitingGateId
                            }`
                          : ""}
                      </small>
                    </div>
                  </div>

                  {/* Yield bar */}
                  <div
                    style={{
                      height: 6,
                      borderRadius: 999,
                      background: "rgba(148, 163, 184, 0.14)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        height: "100%",
                        width: `${Math.max(0, Math.min(100, yieldState.data.yieldPct))}%`,
                        background:
                          yieldState.data.yieldPct >= 95
                            ? "var(--canvas-success, #34d399)"
                            : yieldState.data.yieldPct >= 75
                              ? "var(--canvas-warning, #f59e0b)"
                              : "var(--canvas-danger, #fb7185)",
                      }}
                    />
                  </div>

                  {yieldState.data.worstFailure && (
                    <div className="js-bt-row">
                      <div className="js-bt-text">
                        <strong>Worst Failing Sample</strong>
                        <small>
                          {yieldState.data.worstFailure.violatedCount} failed
                          gate
                          {yieldState.data.worstFailure.violatedCount === 1
                            ? ""
                            : "s"}
                          {yieldState.data.worstFailure.failedGates[0]
                            ? ` · ${yieldState.data.worstFailure.failedGates[0].label}`
                            : ""}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="cl-try-btn"
                        data-yield-preview-worst=""
                        onClick={() =>
                          onPreviewInputs(
                            "Monte Carlo Worst Failure",
                            yieldState.data!.worstFailure!.inputs,
                          )
                        }
                      >
                        Preview
                      </button>
                    </div>
                  )}

                  {yieldState.data.gates.length > 0 && (
                    <>
                      <div className="js-sec-head">
                        <span>Per-Gate Reliability</span>
                        <small className="ei-hint-muted">Pass % · Cpk</small>
                      </div>
                      <div className="js-gate-list">
                        {yieldState.data.gates.map((g) => {
                          const sourceRegionId = g.id.startsWith("ws:")
                            ? g.id.slice(3).split("@")[0]
                            : g.id.split(":")[1];
                          return (
                            <div
                              key={g.id}
                              className="js-gate-row js-interactive-row"
                              data-pass={g.passPct >= 95 ? "true" : "false"}
                              onMouseEnter={() =>
                                onHoverObject?.(sourceRegionId)
                              }
                              onMouseLeave={() => onHoverObject?.(undefined)}
                              onClick={() =>
                                sourceRegionId &&
                                onFrameObject?.(sourceRegionId)
                              }
                            >
                              <span className="js-dom-tag" data-dom={g.domain}>
                                {DOMAIN_TAG[g.domain]}
                              </span>
                              <div className="js-gate-info">
                                <strong title={g.label}>{g.label}</strong>
                                {yieldState.data!.counts.scenarios > 1 && (
                                  <small>{g.scenarioLabel}</small>
                                )}
                              </div>
                              <span className="js-gate-val">
                                {g.passPct.toFixed(0)}% ·{" "}
                                {g.cpk !== null ? g.cpk.toFixed(2) : "—"}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== POLYMORPHIC VARIANT SWEEP ==================== */}
      {mode === "variants" && (
        <div className="js-body">
          {variantModelCount === 0 ? (
            <div className="cl-empty">
              No subsystems with polymorphic variants found on this canvas.
              Define subsystem variants in a model or via the <b>DSL</b> tab to
              sweep alternatives across all unified gates.
            </div>
          ) : (
            <>
              <section className="js-section">
                <div className="ei-form-grid">
                  <label>
                    Rank Objective
                    <select
                      value={variantObjId}
                      data-variants-objective=""
                      onChange={(e) => setVariantObjId(e.target.value)}
                    >
                      <option value="">Feasibility &amp; Margin</option>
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
                        disabled={!variantObjId}
                        aria-pressed={variantObjMode === "min"}
                        onClick={() => setVariantObjMode("min")}
                      >
                        Min
                      </button>
                      <button
                        type="button"
                        disabled={!variantObjId}
                        aria-pressed={variantObjMode === "max"}
                        onClick={() => setVariantObjMode("max")}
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
                  data-run-variants=""
                  onClick={runVariants}
                >
                  <GitBranch size={12} /> Sweep Polymorphic Variants
                </button>
              </section>

              {variantsState?.error && (
                <div className="js-banner" data-status="infeasible">
                  <AlertTriangle size={14} />
                  <div>
                    <strong>Variant Sweep Error</strong>
                    <small>{variantsState.error}</small>
                  </div>
                </div>
              )}

              {variantsState?.data && (
                <section className="js-section" data-variants-results="">
                  <div
                    className="js-banner"
                    data-status={
                      variantsState.data.feasibleCount > 0
                        ? "already-feasible"
                        : "infeasible"
                    }
                  >
                    {variantsState.data.feasibleCount > 0 ? (
                      <CheckCircle2 size={15} />
                    ) : (
                      <AlertTriangle size={15} />
                    )}
                    <div>
                      <strong>
                        {variantsState.data.feasibleCount}/
                        {variantsState.data.totalVariants} variants pass all
                        gates
                      </strong>
                      <small>
                        {variantsState.data.best
                          ? `Best: ${variantsState.data.best.modelName} / ${variantsState.data.best.variantName}`
                          : "No variant satisfies every active gate."}
                      </small>
                    </div>
                  </div>

                  <div className="js-gate-list">
                    {variantsState.data.rows.map((row) => (
                      <div
                        key={`${row.modelId}:${row.variantId}`}
                        className="js-gate-row js-interactive-row"
                        data-pass={row.pass ? "true" : "false"}
                        onMouseEnter={() => onHoverObject?.(row.modelId)}
                        onMouseLeave={() => onHoverObject?.(undefined)}
                        onClick={() => onFrameObject?.(row.modelId)}
                      >
                        <span className="cl-rank">#{row.rank}</span>
                        <div className="js-gate-info">
                          <strong>
                            {row.variantName}
                            {row.isActive ? " (active)" : ""}
                          </strong>
                          <small>{row.modelName}</small>
                        </div>
                        <span className="js-gate-val">
                          {row.objectiveDisplay !== undefined
                            ? `${formatCompactNumber(row.objectiveDisplay)}${row.objectiveUnit ? ` ${row.objectiveUnit}` : ""}`
                            : row.pass
                              ? `+${(row.worstMargin * 100).toFixed(0)}%`
                              : `${row.violatedCount} fail`}
                        </span>
                        <span
                          className="js-gate-status"
                          data-pass={row.pass ? "true" : "false"}
                        >
                          {row.pass ? "✓" : "✕"}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== BODE MAGNITUDE/PHASE & STABILITY MARGINS ==================== */}
      {mode === "bode" && (
        <div className="js-body">
          <section className="js-section">
            <div
              className="ei-form-grid"
              style={{ gridTemplateColumns: "1fr" }}
            >
              <label>
                Numerator N(s) (descending powers, numbers or @symbol)
                <input
                  type="text"
                  data-bode-num=""
                  value={bodeNumText}
                  placeholder="e.g. @k_gain or 1000"
                  onChange={(e) => setBodeNumText(e.target.value)}
                />
              </label>
              <label>
                Denominator D(s) (descending powers, numbers or @symbol)
                <input
                  type="text"
                  data-bode-den=""
                  value={bodeDenText}
                  placeholder="e.g. 1, 12, 100 or 1, @c_damp, @k_stiff"
                  onChange={(e) => setBodeDenText(e.target.value)}
                />
              </label>
            </div>

            <div className="ei-form-grid">
              <label>
                fMin (Hz)
                <input
                  type="number"
                  min={1e-6}
                  step="any"
                  data-bode-fmin=""
                  value={bodeFMinText}
                  onChange={(e) => setBodeFMinText(e.target.value)}
                />
              </label>
              <label>
                fMax (Hz)
                <input
                  type="number"
                  min={1e-5}
                  step="any"
                  data-bode-fmax=""
                  value={bodeFMaxText}
                  onChange={(e) => setBodeFMaxText(e.target.value)}
                />
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Sweep Resolution
                <select
                  value={bodePoints}
                  data-bode-points=""
                  onChange={(e) => setBodePoints(Number(e.target.value))}
                >
                  {[100, 200, 400].map((n) => (
                    <option key={n} value={n}>
                      {n} log-spaced points
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {(editableInputs.length > 0 || resolvedEquations.length > 0) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {[...editableInputs, ...resolvedEquations]
                  .slice(0, 6)
                  .map((sym) => (
                    <button
                      key={sym.id}
                      type="button"
                      className="cl-try-btn"
                      title={`Append @${sym.name} to numerator`}
                      onClick={() =>
                        setBodeNumText((prev) =>
                          prev.trim()
                            ? `${prev.trim()}, @${sym.name}`
                            : `@${sym.name}`,
                        )
                      }
                    >
                      @{sym.name}
                    </button>
                  ))}
              </div>
            )}

            <button
              type="button"
              className="cl-solve-btn"
              style={{ marginLeft: 0, justifyContent: "center" }}
              data-run-bode=""
              onClick={runBode}
            >
              <TrendingUp size={12} /> Run Bode Sweep
            </button>
          </section>

          {bodeState?.error && (
            <div className="js-banner" data-status="infeasible">
              <AlertTriangle size={14} />
              <div>
                <strong>Bode Sweep Error</strong>
                <small>{bodeState.error}</small>
              </div>
            </div>
          )}

          {bodeState?.data && <BodeResultsView data={bodeState.data} />}
        </div>
      )}
    </div>
  );
}

function parseBodeCoeffList(text: string, label: string): UnifiedBodeCoeff[] {
  const tokens = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!tokens.length) {
    throw new Error(
      `${label} requires at least one numeric value or @symbol reference.`,
    );
  }
  return tokens.map((tok) => {
    const num = Number(tok);
    if (tok !== "" && !Number.isNaN(num) && Number.isFinite(num)) {
      return num;
    }
    return tok;
  });
}

function formatFreqHz(hz: number | null): string {
  if (hz === null || !Number.isFinite(hz)) return "—";
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  if (hz >= 1) return `${hz.toFixed(2)} Hz`;
  if (hz >= 1e-3) return `${(hz * 1e3).toFixed(1)} mHz`;
  return `${hz.toExponential(1)} Hz`;
}

function formatDecadeTick(exp: number): string {
  const val = Math.pow(10, exp);
  if (exp >= 6) return `${val / 1e6}M`;
  if (exp >= 3) return `${val / 1e3}k`;
  if (exp >= 0) return String(Math.round(val));
  return val.toFixed(Math.min(3, -exp));
}

function BodeResultsView({ data }: { data: UnifiedBodeResult }) {
  const W = 340;
  const magH = 148;
  const phaseH = 152;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padBMag = 16;
  const padBPhase = 30;
  const plotW = W - padL - padR;
  const magPlotH = magH - padT - padBMag;
  const phasePlotH = phaseH - padT - padBPhase;

  const logMin = Math.log10(data.fMinHz);
  const logMax = Math.log10(data.fMaxHz);
  const logSpan = Math.max(1e-9, logMax - logMin);
  const sx = (freqHz: number) =>
    padL + ((Math.log10(Math.max(1e-18, freqHz)) - logMin) / logSpan) * plotW;

  const finiteMags = data.points
    .map((p) => p.magnitudeDb)
    .filter((v) => Number.isFinite(v));
  const rawMinMag = finiteMags.length ? Math.min(...finiteMags) : -40;
  const rawMaxMag = finiteMags.length ? Math.max(...finiteMags) : 20;
  const magPad = Math.max(6, (rawMaxMag - rawMinMag) * 0.12);
  const minMag = Math.floor((rawMinMag - magPad) / 10) * 10;
  const maxMag = Math.ceil((rawMaxMag + magPad) / 10) * 10;
  const magSpan = Math.max(1e-6, maxMag - minMag);
  const syMag = (db: number) => {
    const clamped = Number.isFinite(db)
      ? Math.max(minMag, Math.min(maxMag, db))
      : minMag;
    return padT + magPlotH - ((clamped - minMag) / magSpan) * magPlotH;
  };

  const phases = data.points
    .map((p) => p.phaseDeg)
    .filter((v) => Number.isFinite(v));
  const rawMinPh = phases.length ? Math.min(...phases, -180) : -180;
  const rawMaxPh = phases.length ? Math.max(...phases, 0) : 0;
  const minPh = Math.floor(rawMinPh / 45) * 45;
  const maxPh = Math.ceil(rawMaxPh / 45) * 45;
  const phSpan = Math.max(45, maxPh - minPh);
  const syPh = (deg: number) =>
    padT + phasePlotH - ((deg - minPh) / phSpan) * phasePlotH;

  const magPolyline = data.points
    .map((p) => `${sx(p.freqHz).toFixed(1)},${syMag(p.magnitudeDb).toFixed(1)}`)
    .join(" ");
  const phasePolyline = data.points
    .map((p) => `${sx(p.freqHz).toFixed(1)},${syPh(p.phaseDeg).toFixed(1)}`)
    .join(" ");

  const minExp = Math.ceil(logMin);
  const maxExp = Math.floor(logMax);
  const decadeExps: number[] = [];
  for (let e = minExp; e <= maxExp; e++) {
    decadeExps.push(e);
  }
  const showZeroDb = minMag <= 0 && maxMag >= 0;
  const showMinus180 = minPh <= -180 && maxPh >= -180;

  const pmTone =
    data.phaseMarginDeg === null
      ? undefined
      : data.phaseMarginDeg >= 30
        ? "var(--canvas-success, #34d399)"
        : data.phaseMarginDeg > 0
          ? "var(--canvas-warning, #f59e0b)"
          : "var(--canvas-danger, #fb7185)";
  const gmTone =
    data.gainMarginDb === null
      ? undefined
      : data.gainMarginDb >= 6
        ? "var(--canvas-success, #34d399)"
        : data.gainMarginDb > 0
          ? "var(--canvas-warning, #f59e0b)"
          : "var(--canvas-danger, #fb7185)";

  return (
    <section className="js-section" data-bode-results="">
      {/* KPI Chips */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 6,
        }}
      >
        <div
          className="js-var-row"
          data-bode-kpi="dc-gain"
          style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
        >
          <small className="ei-hint-muted">DC Gain</small>
          <b>
            {data.dcGainDb !== null ? `${data.dcGainDb.toFixed(1)} dB` : "—"}
          </b>
        </div>
        <div
          className="js-var-row"
          data-bode-kpi="bandwidth"
          style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
        >
          <small className="ei-hint-muted">−3 dB BW</small>
          <b>{formatFreqHz(data.bandwidthHz)}</b>
        </div>
        <div
          className="js-var-row"
          data-bode-kpi="phase-margin"
          style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
        >
          <small className="ei-hint-muted">Phase Margin</small>
          <b style={{ color: pmTone }}>
            {data.phaseMarginDeg !== null
              ? `${data.phaseMarginDeg.toFixed(1)}°`
              : "—"}
          </b>
        </div>
        <div
          className="js-var-row"
          data-bode-kpi="gain-margin"
          style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
        >
          <small className="ei-hint-muted">Gain Margin</small>
          <b style={{ color: gmTone }}>
            {data.gainMarginDb !== null
              ? `${data.gainMarginDb.toFixed(1)} dB`
              : "—"}
          </b>
        </div>
      </div>

      {/* Stacked SVG 1: Magnitude (dB) */}
      <svg
        viewBox={`0 0 ${W} ${magH}`}
        data-bode-svg="magnitude"
        style={{
          width: "100%",
          height: "auto",
          borderRadius: 10,
          background: "rgba(8, 11, 16, 0.85)",
          border: "1px solid rgba(148, 163, 184, 0.14)",
        }}
        aria-label="Bode Magnitude Plot (dB)"
      >
        {[0, 0.5, 1].map((t) => (
          <line
            key={t}
            x1={padL}
            y1={padT + t * magPlotH}
            x2={W - padR}
            y2={padT + t * magPlotH}
            stroke="rgba(148, 163, 184, 0.12)"
            strokeDasharray="3 3"
          />
        ))}
        {decadeExps.map((exp) => {
          const x = sx(Math.pow(10, exp));
          return (
            <line
              key={exp}
              x1={x}
              y1={padT}
              x2={x}
              y2={magH - padBMag}
              stroke="rgba(148, 163, 184, 0.12)"
              strokeDasharray="3 3"
            />
          );
        })}
        {showZeroDb && (
          <line
            x1={padL}
            y1={syMag(0)}
            x2={W - padR}
            y2={syMag(0)}
            stroke="rgba(245, 158, 11, 0.5)"
            strokeDasharray="4 3"
          />
        )}
        <line
          x1={padL}
          y1={magH - padBMag}
          x2={W - padR}
          y2={magH - padBMag}
          stroke="rgba(148, 163, 184, 0.35)"
        />
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={magH - padBMag}
          stroke="rgba(148, 163, 184, 0.35)"
        />
        <text
          x={padL - 5}
          y={padT + 5}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {maxMag.toFixed(0)}
        </text>
        <text
          x={padL - 5}
          y={padT + magPlotH / 2 + 3}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {((maxMag + minMag) / 2).toFixed(0)}
        </text>
        <text
          x={padL - 5}
          y={magH - padBMag}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {minMag.toFixed(0)}
        </text>
        <text
          x={padL + 6}
          y={padT + 10}
          fontSize="9"
          fill="#cbd5e1"
          fontWeight="600"
        >
          Magnitude (dB)
        </text>
        <polyline
          fill="none"
          stroke="#38bdf8"
          strokeWidth="1.8"
          points={magPolyline}
        />
        {data.bandwidthHz !== null && data.dcGainDb !== null && (
          <circle
            cx={sx(data.bandwidthHz)}
            cy={syMag(data.dcGainDb - 3)}
            r={3.5}
            fill="#34d399"
            stroke="#0b1018"
            strokeWidth={1}
          >
            <title>-3 dB BW: {formatFreqHz(data.bandwidthHz)}</title>
          </circle>
        )}
        {data.gainCrossoverHz !== null && (
          <circle
            cx={sx(data.gainCrossoverHz)}
            cy={syMag(0)}
            r={3.8}
            fill="#f59e0b"
            stroke="#0b1018"
            strokeWidth={1}
          >
            <title>
              Gain Crossover (0 dB): {formatFreqHz(data.gainCrossoverHz)}
            </title>
          </circle>
        )}
      </svg>

      {/* Stacked SVG 2: Phase (deg) */}
      <svg
        viewBox={`0 0 ${W} ${phaseH}`}
        data-bode-svg="phase"
        style={{
          width: "100%",
          height: "auto",
          borderRadius: 10,
          background: "rgba(8, 11, 16, 0.85)",
          border: "1px solid rgba(148, 163, 184, 0.14)",
        }}
        aria-label="Bode Phase Plot (degrees)"
      >
        {[0, 0.5, 1].map((t) => (
          <line
            key={t}
            x1={padL}
            y1={padT + t * phasePlotH}
            x2={W - padR}
            y2={padT + t * phasePlotH}
            stroke="rgba(148, 163, 184, 0.12)"
            strokeDasharray="3 3"
          />
        ))}
        {decadeExps.map((exp) => {
          const x = sx(Math.pow(10, exp));
          return (
            <g key={exp}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={phaseH - padBPhase}
                stroke="rgba(148, 163, 184, 0.12)"
                strokeDasharray="3 3"
              />
              <text
                x={x}
                y={phaseH - padBPhase + 11}
                textAnchor="middle"
                fontSize="8.5"
                fill="#94a3b8"
                fontFamily="ui-monospace, monospace"
              >
                {formatDecadeTick(exp)}
              </text>
            </g>
          );
        })}
        {showMinus180 && (
          <line
            x1={padL}
            y1={syPh(-180)}
            x2={W - padR}
            y2={syPh(-180)}
            stroke="rgba(251, 113, 133, 0.55)"
            strokeDasharray="4 3"
          />
        )}
        <line
          x1={padL}
          y1={phaseH - padBPhase}
          x2={W - padR}
          y2={phaseH - padBPhase}
          stroke="rgba(148, 163, 184, 0.35)"
        />
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={phaseH - padBPhase}
          stroke="rgba(148, 163, 184, 0.35)"
        />
        <text
          x={padL - 5}
          y={padT + 5}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {maxPh.toFixed(0)}°
        </text>
        <text
          x={padL - 5}
          y={padT + phasePlotH / 2 + 3}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {((maxPh + minPh) / 2).toFixed(0)}°
        </text>
        <text
          x={padL - 5}
          y={phaseH - padBPhase}
          textAnchor="end"
          fontSize="8.5"
          fill="#94a3b8"
          fontFamily="ui-monospace, monospace"
        >
          {minPh.toFixed(0)}°
        </text>
        <text
          x={padL + 6}
          y={padT + 10}
          fontSize="9"
          fill="#cbd5e1"
          fontWeight="600"
        >
          Phase (°)
        </text>
        <text
          x={padL + plotW / 2}
          y={phaseH - 4}
          textAnchor="middle"
          fontSize="9"
          fill="#cbd5e1"
          fontWeight="600"
        >
          Frequency (Hz, log)
        </text>
        <polyline
          fill="none"
          stroke="#c084fc"
          strokeWidth="1.8"
          points={phasePolyline}
        />
        {data.gainCrossoverHz !== null && data.phaseMarginDeg !== null && (
          <line
            x1={sx(data.gainCrossoverHz)}
            y1={syPh(-180)}
            x2={sx(data.gainCrossoverHz)}
            y2={syPh(data.phaseMarginDeg - 180)}
            stroke="#f59e0b"
            strokeWidth={2}
          >
            <title>
              Phase Margin: {data.phaseMarginDeg.toFixed(1)}° @{" "}
              {formatFreqHz(data.gainCrossoverHz)}
            </title>
          </line>
        )}
        {data.phaseCrossoverHz !== null && (
          <circle
            cx={sx(data.phaseCrossoverHz)}
            cy={syPh(-180)}
            r={3.8}
            fill="#fb7185"
            stroke="#0b1018"
            strokeWidth={1}
          >
            <title>
              Phase Crossover (−180°): {formatFreqHz(data.phaseCrossoverHz)}
            </title>
          </circle>
        )}
      </svg>

      {(data.gainCrossoverHz !== null || data.phaseCrossoverHz !== null) && (
        <small className="ei-hint-muted">
          {data.gainCrossoverHz !== null
            ? `Gain crossover: ${formatFreqHz(data.gainCrossoverHz)}`
            : ""}
          {data.gainCrossoverHz !== null && data.phaseCrossoverHz !== null
            ? " · "
            : ""}
          {data.phaseCrossoverHz !== null
            ? `Phase crossover: ${formatFreqHz(data.phaseCrossoverHz)}`
            : ""}
        </small>
      )}
    </section>
  );
}

function ParetoResultsView({
  data,
  picked,
  committed,
  onSelect,
  onCommit,
}: {
  data: UnifiedParetoResult;
  picked: UnifiedParetoCandidate | null;
  committed: boolean;
  onSelect: (cand: UnifiedParetoCandidate, label: string) => void;
  onCommit: (cand: UnifiedParetoCandidate) => void;
}) {
  const objA = data.objectives[0];
  const objB = data.objectives[1];
  const W = 340;
  const H = 182;
  const padL = 46;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xs = data.frontier.map((c) => c.objectivesDisplay[objA.id] ?? 0);
  const ys = data.frontier.map((c) => c.objectivesDisplay[objB.id] ?? 0);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 1;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 1;
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);

  const sx = (v: number) =>
    padL + (xs.length <= 1 ? plotW / 2 : ((v - minX) / spanX) * plotW);
  const sy = (v: number) =>
    padT + plotH - (ys.length <= 1 ? plotH / 2 : ((v - minY) / spanY) * plotH);

  const polylinePts = data.frontier
    .map(
      (c) =>
        `${sx(c.objectivesDisplay[objA.id] ?? 0).toFixed(1)},${sy(c.objectivesDisplay[objB.id] ?? 0).toFixed(1)}`,
    )
    .join(" ");

  return (
    <section className="js-section" data-pareto-results="">
      <div
        className="js-banner"
        data-status={data.frontierCount > 0 ? "solved" : "infeasible"}
      >
        {data.frontierCount > 0 ? (
          <Sparkles size={15} />
        ) : (
          <AlertTriangle size={15} />
        )}
        <div>
          <strong>
            {data.frontierCount} Pareto-optimal design
            {data.frontierCount === 1 ? "" : "s"}
          </strong>
          <small>
            {data.feasibleCount}/{data.evaluatedCount} samples feasible across
            active gates
          </small>
        </div>
      </div>

      {data.frontier.length > 0 && (
        <>
          {/* Interactive SVG Pareto Scatter */}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{
              width: "100%",
              height: "auto",
              borderRadius: 10,
              background: "rgba(8, 11, 16, 0.85)",
              border: "1px solid rgba(148, 163, 184, 0.14)",
            }}
            aria-label={`Pareto frontier of ${objA.name} vs ${objB.name}`}
          >
            {/* Gridlines */}
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line
                  x1={padL}
                  y1={padT + t * plotH}
                  x2={W - padR}
                  y2={padT + t * plotH}
                  stroke="rgba(148, 163, 184, 0.12)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={padL + t * plotW}
                  y1={padT}
                  x2={padL + t * plotW}
                  y2={H - padB}
                  stroke="rgba(148, 163, 184, 0.12)"
                  strokeDasharray="3 3"
                />
              </g>
            ))}

            {/* Axes */}
            <line
              x1={padL}
              y1={H - padB}
              x2={W - padR}
              y2={H - padB}
              stroke="rgba(148, 163, 184, 0.35)"
            />
            <line
              x1={padL}
              y1={padT}
              x2={padL}
              y2={H - padB}
              stroke="rgba(148, 163, 184, 0.35)"
            />

            {/* Tick values */}
            <text
              x={padL}
              y={H - padB + 12}
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-monospace, monospace"
            >
              {formatCompactNumber(minX)}
            </text>
            <text
              x={W - padR}
              y={H - padB + 12}
              textAnchor="end"
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-monospace, monospace"
            >
              {formatCompactNumber(maxX)}
            </text>
            <text
              x={padL - 5}
              y={H - padB}
              textAnchor="end"
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-monospace, monospace"
            >
              {formatCompactNumber(minY)}
            </text>
            <text
              x={padL - 5}
              y={padT + 6}
              textAnchor="end"
              fontSize="9"
              fill="#94a3b8"
              fontFamily="ui-monospace, monospace"
            >
              {formatCompactNumber(maxY)}
            </text>

            {/* Axis labels */}
            <text
              x={padL + plotW / 2}
              y={H - 5}
              textAnchor="middle"
              fontSize="9.5"
              fill="#cbd5e1"
              fontWeight="600"
            >
              {objA.name}
              {objA.unit ? ` (${objA.unit})` : ""} [{objA.mode}]
            </text>
            <text
              x={11}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="9.5"
              fill="#cbd5e1"
              fontWeight="600"
              transform={`rotate(-90, 11, ${padT + plotH / 2})`}
            >
              {objB.name}
              {objB.unit ? ` (${objB.unit})` : ""} [{objB.mode}]
            </text>

            {/* Frontier polyline */}
            {data.frontier.length > 1 && (
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.6"
                strokeOpacity="0.7"
                points={polylinePts}
              />
            )}

            {/* Frontier points */}
            {data.frontier.map((cand, idx) => {
              const cxPt = sx(cand.objectivesDisplay[objA.id] ?? 0);
              const cyPt = sy(cand.objectivesDisplay[objB.id] ?? 0);
              const isKnee = data.knee?.index === cand.index;
              const isPicked = picked?.index === cand.index;
              return (
                <circle
                  key={cand.index}
                  cx={cxPt}
                  cy={cyPt}
                  r={isPicked ? 5.5 : isKnee ? 4.8 : 3.6}
                  fill={isKnee ? "#f59e0b" : isPicked ? "#f8fafc" : "#38bdf8"}
                  stroke={isPicked ? "#38bdf8" : "#0b1018"}
                  strokeWidth={isPicked ? 2 : 1}
                  style={{ cursor: "pointer" }}
                  data-pareto-point={idx}
                  onClick={() =>
                    onSelect(cand, isKnee ? "Knee" : `#${idx + 1}`)
                  }
                >
                  <title>
                    {isKnee ? "Knee · " : ""}
                    {objA.name}:{" "}
                    {formatCompactNumber(cand.objectivesDisplay[objA.id])}{" "}
                    {objA.unit}, {objB.name}:{" "}
                    {formatCompactNumber(cand.objectivesDisplay[objB.id])}{" "}
                    {objB.unit}
                  </title>
                </circle>
              );
            })}
          </svg>

          {/* Quick Jump Chips: Knee & Extremes */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {data.knee && (
              <button
                type="button"
                className="cl-try-btn"
                data-pareto-knee=""
                onClick={() => onSelect(data.knee!, "Knee")}
              >
                Knee Point
              </button>
            )}
            {data.extremes.map((ext) => (
              <button
                key={ext.objectiveId}
                type="button"
                className="cl-try-btn"
                data-pareto-extreme={ext.objectiveId}
                onClick={() =>
                  onSelect(ext.candidate, `Best ${ext.objectiveName}`)
                }
              >
                {ext.mode === "min" ? "Min" : "Max"} {ext.objectiveName}
              </button>
            ))}
          </div>

          {/* Selected Candidate Inspector */}
          {picked && (
            <div className="js-var-list">
              <div className="js-var-row">
                <strong>
                  {objA.name} ({objA.mode})
                </strong>
                <span className="js-var-vals">
                  <b>
                    {formatCompactNumber(picked.objectivesDisplay[objA.id])}{" "}
                    {objA.unit}
                  </b>
                </span>
              </div>
              <div className="js-var-row">
                <strong>
                  {objB.name} ({objB.mode})
                </strong>
                <span className="js-var-vals">
                  <b>
                    {formatCompactNumber(picked.objectivesDisplay[objB.id])}{" "}
                    {objB.unit}
                  </b>
                </span>
              </div>
              <div
                className="js-var-row"
                style={{ justifyContent: "flex-end", gap: 6 }}
              >
                <button
                  type="button"
                  className="cl-try-btn"
                  data-pareto-preview=""
                  onClick={() => onSelect(picked, "Candidate")}
                >
                  Preview
                </button>
                <button
                  type="button"
                  className="cl-solve-btn"
                  data-pareto-commit=""
                  onClick={() => onCommit(picked)}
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
          )}
        </>
      )}
    </section>
  );
}
