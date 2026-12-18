import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  GitBranch,
  Layers,
  Plus,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { unscaleUnitValue } from "../../notebook/scientific";
import { branchInputs, type AssumptionEdit } from "../branchAssumptions";
import {
  discoverCsvHardwareCatalogs,
  evaluateHardwareCatalog,
  type HardwareOption,
} from "../componentCatalog";
import type { DesignPoint } from "../designSpace";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import {
  solveParetoFrontier,
  type MultiVarFrontierResult,
} from "../frontierSolver";
import { runMonteCarloYield } from "../monteCarlo";
import type { LiveRequest, LiveResult } from "../liveDesign";
import type { Cell } from "../liveDesign.worker";
import {
  analyzeCaseMargins,
  computeCanvasPareto,
  computeComponentSwaps,
  computeSensitivityTornado,
  computeToleranceAudit,
  type TornadoRow,
} from "../searchAnalysis";
import { fmt } from "./designFormatting";
import "../styles/searchAnalytics.css";

export type SearchCardMode = "map" | "tornado" | "pareto" | "swaps" | "yield";

type Props = {
  mode: Exclude<SearchCardMode, "map">;
  page: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  point?: DesignPoint;
  current?: LiveResult;
  cells: (Cell | undefined)[];
  goalUnit: string;
  canFork: boolean;
  onApplyInputs: (inputs: LiveRequest["inputs"]) => void;
  onBranchEdit: (edit: Record<string, AssumptionEdit>, name?: string) => void;
  onForkPoint?: (name: string, inputs: LiveRequest["inputs"]) => void;
  onPlotAxes: (a: string, b?: string) => void;
  onOpenProblem?: (problemId: string) => void;
};

export function CanvasSearchAnalytics({
  mode,
  page,
  problem,
  request,
  point,
  current,
  cells,
  goalUnit,
  canFork,
  onApplyInputs,
  onBranchEdit,
  onForkPoint,
  onPlotAxes,
}: Props) {
  const [tolerancePct, setTolerancePct] = useState<number>(0);
  const [mcSigmaPct, setMcSigmaPct] = useState<number>(3);
  const [mcSamples, setMcSamples] = useState<number>(2000);
  const [pickedAxes, setPickedAxes] = useState<string[]>([]);
  const [paretoX, setParetoX] = useState<string>();
  const [frontierRun, setFrontierRun] = useState<{
    key: string;
    result: MultiVarFrontierResult;
  }>();
  const [hoverIdx, setHoverIdx] = useState<number>();
  const [customOptions, setCustomOptions] = useState<HardwareOption[]>([]);
  const [addingOpt, setAddingOpt] = useState(false);
  const [optName, setOptName] = useState("");
  const [optValues, setOptValues] = useState<Record<string, string>>({});

  const cases = useMemo(
    () =>
      mode === "tornado"
        ? analyzeCaseMargins(page, problem, request, point)
        : [],
    [mode, page, problem, request, point],
  );

  const tornado = useMemo(
    () =>
      mode === "tornado"
        ? computeSensitivityTornado(page, problem, request, current)
        : [],
    [mode, page, problem, request, current],
  );

  const audit = useMemo(
    () =>
      mode === "tornado" && tolerancePct > 0
        ? computeToleranceAudit(page, problem, request, tolerancePct)
        : undefined,
    [mode, page, problem, request, tolerancePct],
  );

  const frontierKey = `${problem.id}:${request.objective}:${request.stress}:${paretoX ?? ""}`;
  const activeFrontier =
    frontierRun?.key === frontierKey ? frontierRun.result : undefined;

  const monteCarlo = useMemo(
    () =>
      mode === "yield"
        ? runMonteCarloYield(page, problem, request, {
            samples: mcSamples,
            sigmaPct: mcSigmaPct,
            robustOptimize: true,
          })
        : undefined,
    [mode, page, problem, request, mcSamples, mcSigmaPct],
  );

  const slicePareto = useMemo(
    () =>
      mode === "pareto"
        ? computeCanvasPareto(page, problem, request, cells, point, paretoX)
        : undefined,
    [mode, page, problem, request, cells, point, paretoX],
  );

  const pareto = activeFrontier ?? slicePareto;

  const swaps = useMemo(
    () =>
      mode === "swaps"
        ? computeComponentSwaps(page, problem, request, current)
        : [],
    [mode, page, problem, request, current],
  );

  const editableInputs = useMemo(
    () =>
      mode === "swaps"
        ? branchInputs(page, problem)
            .filter((inp) => inp.axis || inp.cases.length > 0 || inp.release)
            .sort(
              (a, b) => Number(b.cases.length > 0) - Number(a.cases.length > 0),
            )
            .slice(0, 6)
        : [],
    [mode, page, problem],
  );

  const csvCatalogOptions = useMemo(
    () => (mode === "swaps" ? discoverCsvHardwareCatalogs(page, problem) : []),
    [mode, page, problem],
  );

  const evaluatedCatalog = useMemo(() => {
    if (mode !== "swaps") return [];
    const combined = [...csvCatalogOptions, ...customOptions];
    if (!combined.length) return [];
    try {
      return evaluateHardwareCatalog(page, problem, request, combined, true);
    } catch {
      return [];
    }
  }, [mode, page, problem, request, csvCatalogOptions, customOptions]);

  if (mode === "yield" && monteCarlo) {
    const mc = monteCarlo;
    const yieldGrade =
      mc.yieldPct >= 95 ? "high" : mc.yieldPct >= 70 ? "mid" : "low";
    const cpkGrade =
      mc.cpk === null
        ? undefined
        : mc.cpk >= 1.33
          ? "high"
          : mc.cpk >= 1.0
            ? "mid"
            : "low";
    const maxBin = Math.max(1, ...mc.histogram.map((b) => b.count));
    const W = 440;
    const H = 92;
    const padL = 10;
    const padR = 10;
    const padT = 13;
    const padB = 18;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const lo = mc.min ?? 0;
    const hi = mc.max ?? 1;
    const span = hi - lo > 1e-12 ? hi - lo : 1;
    const xOf = (v: number) =>
      padL + Math.max(0, Math.min(1, (v - lo) / span)) * plotW;

    return (
      <div className="csa-panel" data-analytics-mode="yield" data-mc-panel="">
        <div className="csa-head">
          <span className="csa-title">
            <Sparkles size={13} /> Monte Carlo Yield ·{" "}
            {mc.samples.toLocaleString()} draws
            <small>
              <Zap
                size={10}
                style={{ display: "inline", verticalAlign: "-1px" }}
              />{" "}
              {mc.elapsedMs.toFixed(1)} ms
              {mc.closedLoop ? " · Closed-loop" : ""}
            </small>
          </span>
          <div
            className="csa-tol"
            role="group"
            aria-label="1-sigma uncertainty"
          >
            {[2, 3, 5, 8].map((sig) => (
              <button
                key={sig}
                type="button"
                aria-pressed={mcSigmaPct === sig}
                onClick={() => setMcSigmaPct(sig)}
              >
                ±{sig}% 1σ
              </button>
            ))}
            {[2000, 10000].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={mcSamples === n}
                onClick={() => setMcSamples(n)}
              >
                {n / 1000}k
              </button>
            ))}
          </div>
        </div>

        <div className="csa-mc-kpis">
          <div className="csa-mc-kpi" data-grade={yieldGrade}>
            <small>Pass Yield</small>
            <strong>{mc.yieldPct.toFixed(1)}%</strong>
          </div>
          <div className="csa-mc-kpi" data-grade={cpkGrade}>
            <small>Process Cpk</small>
            <strong>{mc.cpk !== null ? mc.cpk.toFixed(2) : "—"}</strong>
          </div>
          <div className="csa-mc-kpi">
            <small>Mean ± 1σ</small>
            <strong>
              {mc.mean !== null ? mc.mean.toFixed(2) : "—"}
              {mc.stdDev !== null ? ` ± ${mc.stdDev.toFixed(2)}` : ""}
            </strong>
          </div>
          <div className="csa-mc-kpi">
            <small>P5 – P95</small>
            <strong>
              {mc.p05 !== null && mc.p95 !== null
                ? `${mc.p05.toFixed(2)}–${mc.p95.toFixed(2)}`
                : "—"}
            </strong>
          </div>
        </div>

        {mc.histogram.length > 0 && (
          <svg
            className="csa-mc-svg"
            viewBox={`0 0 ${W} ${H}`}
            aria-label={`Monte Carlo distribution of ${mc.metricName}`}
          >
            {mc.histogram.map((bin, i) => {
              const bw = plotW / mc.histogram.length;
              const bx = padL + i * bw;
              const totalH = (bin.count / maxBin) * plotH;
              const passH = (bin.passCount / maxBin) * plotH;
              const failH = totalH - passH;
              return (
                <g key={i}>
                  {failH > 0 && (
                    <rect
                      x={bx + 1}
                      y={padT + plotH - totalH}
                      width={Math.max(1, bw - 2)}
                      height={failH}
                      rx="1.5"
                      fill="rgba(251, 113, 133, 0.72)"
                    />
                  )}
                  {passH > 0 && (
                    <rect
                      x={bx + 1}
                      y={padT + plotH - passH}
                      width={Math.max(1, bw - 2)}
                      height={passH}
                      rx="1.5"
                      fill="rgba(52, 211, 153, 0.85)"
                    />
                  )}
                </g>
              );
            })}
            {mc.goalTarget !== null && (
              <g>
                <line
                  x1={xOf(mc.goalTarget)}
                  y1={padT}
                  x2={xOf(mc.goalTarget)}
                  y2={padT + plotH}
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
                <text
                  x={Math.min(W - 44, xOf(mc.goalTarget) + 4)}
                  y={padT + 9}
                  fill="#fbbf24"
                  fontSize="9"
                  fontWeight="700"
                >
                  Limit {fmt(mc.goalTarget)}
                </text>
              </g>
            )}
            {mc.nominal !== null && (
              <line
                x1={xOf(mc.nominal)}
                y1={padT}
                x2={xOf(mc.nominal)}
                y2={padT + plotH}
                stroke="#38bdf8"
                strokeWidth="1.5"
              />
            )}
            <text x={padL} y={H - 5} fill="var(--canvas-muted)" fontSize="9">
              {fmt(lo)} {mc.metricUnit}
            </text>
            <text
              x={W - padR}
              y={H - 5}
              textAnchor="end"
              fill="var(--canvas-muted)"
              fontSize="9"
            >
              {fmt(hi)} {mc.metricUnit}
            </text>
          </svg>
        )}

        {mc.varianceDrivers.length > 0 && (
          <div className="csa-mc-drivers">
            <span className="csa-sub">
              Variance Drivers (R² sensitivity to ±{mcSigmaPct}% 1σ)
            </span>
            {mc.varianceDrivers.slice(0, 4).map((d) => (
              <div key={d.id} className="csa-mc-driver-row">
                <b title={d.name}>{d.name}</b>
                <div className="csa-mc-bar-track">
                  <div
                    className="csa-mc-bar-fill"
                    style={{ width: `${Math.max(2, d.sharePct).toFixed(1)}%` }}
                  />
                </div>
                <span>{d.sharePct.toFixed(0)}%</span>
              </div>
            ))}
          </div>
        )}

        {mc.robustCandidate && (
          <div className="csa-mc-robust">
            <div>
              <strong>
                Robust 3σ Optimum: {mc.robustCandidate.yieldPct.toFixed(1)}%
                yield
                {mc.robustCandidate.cpk !== null
                  ? ` (Cpk ${mc.robustCandidate.cpk.toFixed(2)})`
                  : ""}
              </strong>
              <small>
                +{mc.robustCandidate.deltaYieldPct.toFixed(1)}% yield vs current
                operating point · μ = {fmt(mc.robustCandidate.mean)}{" "}
                {mc.metricUnit}
              </small>
            </div>
            <button
              type="button"
              className="csa-act csa-act-frontier"
              onClick={() => onApplyInputs(mc.robustCandidate!.inputs)}
            >
              <Zap size={11} /> Apply 3σ
            </button>
          </div>
        )}
      </div>
    );
  }

  if (mode === "tornado") {
    const maxSpan = Math.max(
      1e-6,
      ...tornado.map((r) =>
        Math.max(Math.abs(r.lowDelta ?? 0), Math.abs(r.highDelta ?? 0)),
      ),
    );
    const toggleAxisPick = (row: TornadoRow) => {
      if (!row.isVariable) return;
      const next = pickedAxes.includes(row.id)
        ? pickedAxes.filter((id) => id !== row.id)
        : [...pickedAxes.slice(-1), row.id];
      setPickedAxes(next);
      if (next.length === 2) {
        onPlotAxes(next[0], next[1]);
        setPickedAxes([]);
      }
    };

    return (
      <div
        className="csa-panel"
        role="region"
        aria-label="Margin budget and sensitivity tornado"
      >
        {cases.length > 0 && (
          <div className="csa-section">
            <div className="csa-head">
              <span>
                <ShieldAlert size={12} /> Stress &amp; case margin budget (
                {cases.length})
              </span>
              <small>Worst-first</small>
            </div>
            <div className="csa-cases">
              {cases.slice(0, 6).map((c) => (
                <div
                  key={c.index}
                  className="csa-case-pill"
                  data-pass={
                    c.pass === false ? "fail" : c.pass ? "pass" : "unknown"
                  }
                  title={
                    c.worstCheckName
                      ? `${c.name}: worst check ${c.worstCheckName} (margin ${c.worstMargin != null ? fmt(c.worstMargin) : "—"} ${c.worstCheckUnit ?? ""})`
                      : c.name
                  }
                >
                  <span className="csa-case-name">{c.name}</span>
                  <b>
                    {c.worstMargin != null
                      ? (c.worstMargin >= 0 ? "+" : "") +
                        fmt(c.worstMargin) +
                        (c.worstCheckUnit ? " " + c.worstCheckUnit : "")
                      : c.score != null
                        ? fmt(c.score) + " " + goalUnit
                        : "—"}
                  </b>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="csa-section csa-grow">
          <div className="csa-head">
            <span>
              <TrendingUp size={12} /> Sensitivity tornado
            </span>
            <div
              className="csa-tol-group"
              role="group"
              aria-label="Uncertainty audit"
            >
              {[0, 5, 10].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  aria-pressed={tolerancePct === pct}
                  title={
                    pct === 0
                      ? "Show nominal sensitivity tornado"
                      : `Run ±${pct}% joint uncertainty & measure-first audit`
                  }
                  onClick={() => setTolerancePct(pct)}
                >
                  {pct === 0 ? "Nominal" : `±${pct}%`}
                </button>
              ))}
            </div>
          </div>

          {audit && (
            <div
              className="csa-audit"
              role="status"
              aria-label="Tolerance audit"
            >
              <div className="csa-audit-stats">
                <span data-good={audit.matchRate >= 80 || undefined}>
                  <b>{audit.matchRate}%</b> meet goal ({audit.matched}/
                  {audit.evaluated})
                </span>
                <span>
                  <b>{audit.passRate}%</b> pass checks
                </span>
                {audit.worstScore != null && (
                  <span>
                    Worst:{" "}
                    <b>
                      {fmt(audit.worstScore)} {goalUnit}
                    </b>
                  </span>
                )}
              </div>
              {audit.measureFirst[0] && (
                <div className="csa-measure-first">
                  <AlertTriangle size={12} />
                  <span>
                    Measure first: <b>{audit.measureFirst[0].name}</b> (
                    {fmt(audit.measureFirst[0].span)} {goalUnit} swing at ±
                    {audit.tolerancePct}%)
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="csa-tornado-list">
            {tornado.slice(0, 7).map((row) => {
              const neg = Math.min(0, row.lowDelta ?? 0, row.highDelta ?? 0);
              const pos = Math.max(0, row.lowDelta ?? 0, row.highDelta ?? 0);
              const negPct = Math.min(100, (Math.abs(neg) / maxSpan) * 100);
              const posPct = Math.min(100, (pos / maxSpan) * 100);
              const picked = pickedAxes.includes(row.id);
              return (
                <div
                  key={row.id}
                  className="csa-tornado-row"
                  data-picked={picked || undefined}
                >
                  <button
                    type="button"
                    className="csa-tornado-name"
                    disabled={!row.isVariable}
                    title={
                      row.isVariable
                        ? `${row.name} (${row.lowText} … ${row.highText}) · Click 2 variables to plot them on the 2D Map`
                        : `${row.name} (${row.kind === "case" ? "case override" : "assumption"}: ${row.currentText})`
                    }
                    onClick={() => toggleAxisPick(row)}
                  >
                    <span>{row.name}</span>
                    {!row.isVariable && (
                      <small className="csa-tag">
                        {row.kind === "case" ? "case" : "fixed"}
                      </small>
                    )}
                  </button>
                  <div className="csa-tornado-bar" aria-hidden="true">
                    <div className="csa-half csa-left">
                      <span style={{ width: negPct + "%" }} />
                    </div>
                    <div className="csa-zero" />
                    <div className="csa-half csa-right">
                      <span style={{ width: posPct + "%" }} />
                    </div>
                  </div>
                  <span
                    className="csa-tornado-val"
                    data-gain={row.bestGain > 0 || undefined}
                  >
                    {row.bestGain > 0
                      ? `+${Number(row.bestGain.toPrecision(3))}`
                      : "0"}
                  </span>
                  {row.bestInputs ? (
                    <button
                      type="button"
                      className="csa-act"
                      title={`Move ${row.name} to ${row.bestText} (${row.bestDeltaText})`}
                      onClick={() => onApplyInputs(row.bestInputs!)}
                    >
                      Try
                    </button>
                  ) : row.branchEdit && canFork ? (
                    <button
                      type="button"
                      className="csa-act csa-act-branch"
                      title={`Branch with ${row.name} ${row.bestDeltaText}`}
                      onClick={() => onBranchEdit(row.branchEdit!)}
                    >
                      <GitBranch size={11} /> Fork
                    </button>
                  ) : (
                    <span className="csa-act-empty" />
                  )}
                </div>
              );
            })}
            {!tornado.length && (
              <p className="csa-empty">
                No sensitive upstream inputs found for this objective.
              </p>
            )}
          </div>
          {pickedAxes.length === 1 && (
            <div className="csa-pick-hint">
              Pick a second variable to plot both on the 2D Map
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === "pareto" && pareto) {
    const pts = pareto.points;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = xs.length ? Math.min(...xs) : 0;
    const maxX = xs.length ? Math.max(...xs) : 1;
    const minY = ys.length ? Math.min(...ys) : 0;
    const maxY = ys.length ? Math.max(...ys) : 1;
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const pad = { l: 44, r: 14, t: 14, b: 26 };
    const W = 380;
    const H = 178;
    const sx = (v: number) =>
      pad.l + ((v - minX) / spanX) * (W - pad.l - pad.r);
    const sy = (v: number) =>
      H - pad.b - ((v - minY) / spanY) * (H - pad.t - pad.b);

    const frontierPath = pareto.frontier
      .map(
        (pt, i) =>
          `${i ? "L" : "M"}${sx(pt.x).toFixed(1)},${sy(pt.y).toFixed(1)}`,
      )
      .join(" ");
    const hovered = hoverIdx !== undefined ? pts[hoverIdx] : undefined;
    const knees = activeFrontier?.knees ?? [];

    const runMultiVarFrontier = (axisId = pareto.xAxis.id) => {
      try {
        const result = solveParetoFrontier(page, problem, request, {
          xAxis: axisId,
          budget: 160,
        });
        setParetoX(result.xAxis.id);
        setFrontierRun({
          key: `${problem.id}:${request.objective}:${request.stress}:${result.xAxis.id}`,
          result,
        });
      } catch {
        // Keep slice pareto if problem is unsolvable
      }
    };

    return (
      <div
        className="csa-panel"
        role="region"
        aria-label="Pareto tradeoff frontier"
      >
        <div className="csa-head">
          <span>
            <Sparkles size={12} />{" "}
            {activeFrontier
              ? `${activeFrontier.frontier.length} frontier · ${activeFrontier.evaluated} evals`
              : `Pareto (${pareto.frontier.length} on slice)`}
          </span>
          <div className="csa-pareto-controls">
            <label className="csa-pareto-pick">
              vs.
              <select
                aria-label="Pareto horizontal axis"
                value={pareto.xAxis.id}
                onChange={(e) => {
                  const nextAxis = e.target.value;
                  setParetoX(nextAxis);
                  if (activeFrontier) runMultiVarFrontier(nextAxis);
                }}
              >
                {pareto.options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                    {opt.unit ? ` (${opt.unit})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="csa-act csa-act-frontier"
              aria-label="Find multi-variable Pareto frontier"
              title="Run a multi-variable Pareto solver across all design variables simultaneously"
              onClick={() => runMultiVarFrontier()}
            >
              <Zap size={11} /> Find Frontier
            </button>
          </div>
        </div>

        <div className="csa-pareto-wrap">
          <svg
            className="csa-pareto-svg"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${pareto.yAxis.label} versus ${pareto.xAxis.label} Pareto frontier`}
          >
            <line
              x1={pad.l}
              y1={H - pad.b}
              x2={W - pad.r}
              y2={H - pad.b}
              className="csa-axis"
            />
            <line
              x1={pad.l}
              y1={pad.t}
              x2={pad.l}
              y2={H - pad.b}
              className="csa-axis"
            />
            <text
              x={pad.l - 5}
              y={pad.t + 6}
              className="csa-tick"
              textAnchor="end"
            >
              {fmt(maxY)}
            </text>
            <text
              x={pad.l - 5}
              y={H - pad.b}
              className="csa-tick"
              textAnchor="end"
            >
              {fmt(minY)}
            </text>
            <text x={pad.l} y={H - 8} className="csa-tick" textAnchor="start">
              {fmt(minX)}
            </text>
            <text x={W - pad.r} y={H - 8} className="csa-tick" textAnchor="end">
              {fmt(maxX)}
            </text>
            <text
              x={(pad.l + W - pad.r) / 2}
              y={H - 6}
              className="csa-axis-label"
              textAnchor="middle"
            >
              {pareto.xAxis.label}
              {pareto.xAxis.unit ? ` (${pareto.xAxis.unit})` : ""}
            </text>
            {frontierPath && (
              <path d={frontierPath} className="csa-frontier-line" />
            )}
            {pts.map((pt, i) => (
              <circle
                key={i}
                cx={sx(pt.x)}
                cy={sy(pt.y)}
                r={pt.current ? 5.5 : pt.frontier ? 4.2 : 2.6}
                className="csa-pt"
                data-frontier={pt.frontier || undefined}
                data-current={pt.current || undefined}
                data-fail={pt.pass === false || undefined}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(undefined)}
                onClick={() => onApplyInputs(pt.inputs)}
              >
                <title>
                  {`${pareto.yAxis.label}: ${fmt(pt.y)} ${pareto.yAxis.unit} · ${pareto.xAxis.label}: ${fmt(pt.x)} ${pareto.xAxis.unit} · Click to load design`}
                </title>
              </circle>
            ))}
            {knees.map((k) => (
              <rect
                key={k.role}
                x={sx(k.point.x) - 4.5}
                y={sy(k.point.y) - 4.5}
                width={9}
                height={9}
                transform={`rotate(45 ${sx(k.point.x)} ${sy(k.point.y)})`}
                className="csa-knee-diamond"
                onClick={() => onApplyInputs(k.point.inputs)}
              >
                <title>{`${k.label} · ${fmt(k.point.y)} ${pareto.yAxis.unit} at ${fmt(k.point.x)} ${pareto.xAxis.unit}`}</title>
              </rect>
            ))}
          </svg>
        </div>

        {knees.length > 0 && (
          <div
            className="csa-knees"
            role="group"
            aria-label="Frontier knee concepts"
          >
            {knees.map((k) => (
              <div key={k.role} className="csa-knee-pill">
                <button
                  type="button"
                  title={`Load ${k.label} design onto the probe`}
                  onClick={() => onApplyInputs(k.point.inputs)}
                >
                  <span>{k.label}</span>
                  <b>
                    {fmt(k.point.y)} {pareto.yAxis.unit}
                  </b>
                </button>
                {canFork && onForkPoint && (
                  <button
                    type="button"
                    className="csa-knee-fork"
                    aria-label={`Fork ${k.label}`}
                    title={`Fork ${k.label} as a live branch on the canvas`}
                    onClick={() =>
                      onForkPoint(
                        `${problem.name} · ${k.label}`,
                        k.point.inputs,
                      )
                    }
                  >
                    <GitBranch size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="csa-pareto-foot">
          {hovered ? (
            <span>
              <b>
                {fmt(hovered.y)} {pareto.yAxis.unit}
              </b>{" "}
              at {pareto.xAxis.label} {fmt(hovered.x)} {pareto.xAxis.unit} ·{" "}
              {hovered.frontier ? "On Pareto frontier" : "Dominated"} · Click to
              load
            </span>
          ) : (
            <span>
              {activeFrontier
                ? "Click any knee diamond or green frontier point to load that full N-D design"
                : "Click Find Frontier to search across all variables, or click a point to load"}
            </span>
          )}
        </div>
      </div>
    );
  }

  const openOptionBuilder = () => {
    const initial: Record<string, string> = {};
    for (const inp of editableInputs.slice(0, 3)) {
      const base = inp.axis
        ? (request.inputs[inp.id] ?? inp.value)
        : inp.cases.length
          ? (problem.space.cases[inp.cases[0]]?.inputs[inp.id] ?? inp.value)
          : inp.value;
      initial[inp.id] = String(
        Number(unscaleUnitValue(base - inp.offset, inp.scale).toPrecision(4)),
      );
    }
    setOptName(`Hardware option ${customOptions.length + 1}`);
    setOptValues(initial);
    setAddingOpt(true);
  };

  const commitHardwareOption = () => {
    const overrides: Record<string, number> = {};
    for (const [id, raw] of Object.entries(optValues)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (Number.isFinite(num)) overrides[id] = num;
    }
    if (!Object.keys(overrides).length) return;
    setCustomOptions((prev) => [
      ...prev,
      {
        id: "custom:" + Date.now(),
        name: optName.trim() || `Option ${prev.length + 1}`,
        source: "Hardware option",
        overrides,
      },
    ]);
    setAddingOpt(false);
  };

  return (
    <div
      className="csa-panel"
      role="region"
      aria-label="Architecture and component swaps"
    >
      <div className="csa-head">
        <span>
          <Layers size={12} /> Component &amp; hardware swaps (
          {evaluatedCatalog.length + swaps.length})
        </span>
        <button
          type="button"
          className="csa-act"
          aria-label="Add hardware option"
          onClick={() =>
            addingOpt ? setAddingOpt(false) : openOptionBuilder()
          }
        >
          <Plus size={11} /> {addingOpt ? "Cancel" : "Add option"}
        </button>
      </div>

      {addingOpt && (
        <div
          className="csa-opt-form"
          role="form"
          aria-label="New hardware option"
        >
          <input
            type="text"
            aria-label="Hardware option name"
            placeholder="e.g. Amprius Si-Anode pack"
            value={optName}
            onChange={(e) => setOptName(e.target.value)}
          />
          <div className="csa-opt-fields">
            {editableInputs.slice(0, 3).map((inp) => (
              <label key={inp.id}>
                <span>
                  {inp.name} {inp.unit ? `(${inp.unit})` : ""}
                </span>
                <input
                  type="number"
                  step="any"
                  aria-label={`Option ${inp.name}`}
                  value={optValues[inp.id] ?? ""}
                  onChange={(e) =>
                    setOptValues((prev) => ({
                      ...prev,
                      [inp.id]: e.target.value,
                    }))
                  }
                />
              </label>
            ))}
          </div>
          <div className="csa-opt-form-foot">
            <small>Continuous sizing variables auto-optimize per option</small>
            <button
              type="button"
              className="csa-act csa-act-frontier"
              onClick={commitHardwareOption}
            >
              Evaluate option
            </button>
          </div>
        </div>
      )}

      <div className="csa-swaps">
        {evaluatedCatalog.map((item) => (
          <div
            key={item.id}
            className="csa-swap-row"
            data-match={item.match || undefined}
          >
            <div className="csa-swap-info">
              <strong>
                {item.name}
                <small className="csa-tag csa-tag-hw">
                  {item.source || "catalog"}
                </small>
              </strong>
              <span>{item.error ? item.error : item.summary}</span>
              {item.referenceScore != null && !item.error && (
                <small className="csa-swap-ref">
                  In reference cases: {fmt(item.referenceScore)} {goalUnit} (
                  {item.referenceMatch ? "Pass" : "Miss"})
                </small>
              )}
            </div>
            <div className="csa-swap-score">
              <b>
                {item.score != null ? `${fmt(item.score)} ${goalUnit}` : "—"}
              </b>
              {item.delta != null && (
                <small data-gain={item.delta > 0 || undefined}>
                  {item.delta > 0 ? "+" : ""}
                  {fmt(item.delta)}
                </small>
              )}
            </div>
            <div className="csa-swap-actions">
              {item.inputs && (
                <button
                  type="button"
                  className="csa-act"
                  onClick={() => onApplyInputs(item.inputs!)}
                >
                  <ArrowUpRight size={11} /> Try
                </button>
              )}
              {item.branchEdit && canFork && (
                <button
                  type="button"
                  className="csa-act csa-act-branch"
                  onClick={() => onBranchEdit(item.branchEdit!, item.name)}
                >
                  <GitBranch size={11} /> Fork
                </button>
              )}
            </div>
          </div>
        ))}
        {swaps.map((sw) => (
          <div
            key={sw.id}
            className="csa-swap-row"
            data-match={sw.match || undefined}
          >
            <div className="csa-swap-info">
              <strong>
                {sw.name}
                <small className="csa-tag">{sw.kind}</small>
              </strong>
              <span>{sw.summary}</span>
              {sw.referenceScore != null && (
                <small className="csa-swap-ref">
                  In reference cases: {fmt(sw.referenceScore)} {goalUnit} (
                  {sw.referenceMatch ? "Pass" : "Miss"})
                </small>
              )}
            </div>
            <div className="csa-swap-score">
              <b>{sw.score != null ? `${fmt(sw.score)} ${goalUnit}` : "—"}</b>
              {sw.delta != null && (
                <small data-gain={sw.delta > 0 || undefined}>
                  {sw.delta > 0 ? "+" : ""}
                  {fmt(sw.delta)}
                </small>
              )}
            </div>
            <div className="csa-swap-actions">
              {sw.inputs && (
                <button
                  type="button"
                  className="csa-act"
                  onClick={() => onApplyInputs(sw.inputs!)}
                >
                  <ArrowUpRight size={11} /> Try
                </button>
              )}
              {sw.branchEdit && canFork && (
                <button
                  type="button"
                  className="csa-act csa-act-branch"
                  onClick={() => onBranchEdit(sw.branchEdit!, sw.name)}
                >
                  <GitBranch size={11} /> Fork
                </button>
              )}
            </div>
          </div>
        ))}
        {!swaps.length && !evaluatedCatalog.length && !addingOpt && (
          <p className="csa-empty">
            Click Add option to evaluate coupled hardware specs (or drop a CSV
            component table on the canvas whose columns match model inputs).
          </p>
        )}
      </div>
    </div>
  );
}
