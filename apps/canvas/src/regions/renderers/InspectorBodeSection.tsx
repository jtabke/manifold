import { useState } from "react";
import { AlertTriangle, TrendingUp } from "lucide-react";
import type { Page } from "../document";
import {
  runUnifiedStudy,
  type UnifiedBodeCoeff,
  type UnifiedBodeResult,
} from "../unifiedStudy";

type NamedSymbol = { id: string; name: string };

type Props = {
  page: Page;
  editableInputs: readonly NamedSymbol[];
  resolvedEquations: readonly NamedSymbol[];
};

/** Bode Magnitude/Phase & Stability Margin controls and stacked SVG plots
 * inside InspectorStudyTab. */
export function InspectorBodeSection({
  page,
  editableInputs,
  resolvedEquations,
}: Props) {
  const [bodeNumText, setBodeNumText] = useState("1000");
  const [bodeDenText, setBodeDenText] = useState("0.01, 1.2, 20, 100");
  const [bodeFMinText, setBodeFMinText] = useState("0.1");
  const [bodeFMaxText, setBodeFMaxText] = useState("1000");
  const [bodePoints, setBodePoints] = useState(200);
  const [bodeState, setBodeState] = useState<{
    data: UnifiedBodeResult | null;
    error: string;
  } | null>(null);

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

  return (
    <div className="js-body">
      <section className="js-section">
        <div className="ei-form-grid" style={{ gridTemplateColumns: "1fr" }}>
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
