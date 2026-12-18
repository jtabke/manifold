import { useContext, useMemo, useState } from "react";
import type { Page } from "../document";
import {
  evaluateMissionProfile,
  type MissionProfileSpec,
} from "../missionProfile";
import { SearchActions } from "./CanvasSearch";

type Props = {
  page: Page;
  spec: MissionProfileSpec;
  onChangeSpec?: (next: MissionProfileSpec) => void;
};

const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return m > 0 ? `${m}m ${String(rem).padStart(2, "0")}s` : `${rem}s`;
};

const fmtDist = (m: number) =>
  m >= 1852 ? `${(m / 1852).toFixed(1)} nmi` : `${Math.round(m)} m`;

export function CanvasMissionCard({ page, spec, onChangeSpec }: Props) {
  const actions = useContext(SearchActions);
  const liveTrial = actions?.liveTrial;
  const [selectedSeg, setSelectedSeg] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [dragSeg, setDragSeg] = useState<{
    id: string;
    startX: number;
    baseVal: number;
    isDist: boolean;
    previewVal: number;
  } | null>(null);
  const [traces, setTraces] = useState({
    soc: true,
    voltage: true,
    temp: true,
    mass: true,
  });

  const activeSpec = useMemo<MissionProfileSpec>(() => {
    if (!dragSeg) return spec;
    return {
      ...spec,
      segments: spec.segments.map((s) =>
        s.id === dragSeg.id
          ? dragSeg.isDist
            ? { ...s, distanceM: dragSeg.previewVal }
            : { ...s, durationS: dragSeg.previewVal }
          : s,
      ),
    };
  }, [spec, dragSeg]);

  const evaluation = useMemo(() => {
    try {
      return {
        data: evaluateMissionProfile(page, activeSpec, liveTrial?.inputs),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, activeSpec, liveTrial?.inputs]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "Mission profile unavailable."}
      </div>
    );
  }

  const data = evaluation.data;
  const totalT = Math.max(1, data.totalTimeS);
  const samples = data.samples;

  // SVG chart dimensions
  const W = 560;
  const H = 148;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (t: number) => padL + (t / totalT) * plotW;

  // Normalized 0..1 vertical scales for each trace
  const vMax = Math.max(
    (spec.nominalVoltageV ?? 400) * 1.12,
    ...samples.map((s) => s.voltageV),
  );
  const vMin = Math.min(
    data.limits.minVoltageV * 0.85,
    ...samples.map((s) => s.voltageV),
  );
  const tMin = Math.min(
    spec.ambientTempC ?? 25,
    ...samples.map((s) => s.motorTempC),
  );
  const tMax = Math.max(
    data.limits.maxTempC * 1.12,
    ...samples.map((s) => s.motorTempC),
  );
  const mMax = Math.max(data.initialMassKg * 1.05, 1);
  const mMin = Math.max(0, Math.min(data.finalMassKg * 0.85, mMax * 0.4));

  const yNorm = (v: number, lo: number, hi: number) => {
    const f = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    return padT + (1 - Math.max(0, Math.min(1, f))) * plotH;
  };

  const buildPath = (fn: (s: (typeof samples)[number]) => number) =>
    samples
      .map(
        (s, i) =>
          `${i === 0 ? "M" : "L"}${xOf(s.tS).toFixed(1)},${fn(s).toFixed(1)}`,
      )
      .join(" ");

  const socPath = buildPath((s) => yNorm(s.socPct, 0, 100));
  const voltPath = buildPath((s) => yNorm(s.voltageV, vMin, vMax));
  const tempPath = buildPath((s) => yNorm(s.motorTempC, tMin, tMax));
  const massPath = buildPath((s) => yNorm(s.massKg, mMin, mMax));

  const activeSample =
    hoverIdx !== null && samples[hoverIdx] ? samples[hoverIdx] : null;
  const activeSeg = activeSample
    ? data.segments.find((s) => s.id === activeSample.segmentId)
    : selectedSeg
      ? data.segments.find((s) => s.id === selectedSeg)
      : null;

  const setStore = (energyStore: MissionProfileSpec["energyStore"]) => {
    if (!onChangeSpec) return;
    onChangeSpec({ ...spec, energyStore });
  };

  const toggleTrace = (key: keyof typeof traces) =>
    setTraces((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div
      className="cs-mission"
      role="region"
      aria-label="Chained mission timeline"
      data-mission-card=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Top KPI + Energy Store Bar */}
      <div className="cs-mission-head">
        <div className="cs-mission-status">
          <span
            className="cs-mission-badge"
            data-pass={data.pass ? "true" : "false"}
          >
            {data.pass
              ? "✓ Mission Pass"
              : `✗ ${data.violations.length} Limit Hit`}
          </span>
          {liveTrial && (
            <span
              className="cs-live-trial-pill"
              data-live-trial=""
              title={`Previewing live probe from ${liveTrial.source}`}
            >
              ● Live trial
            </span>
          )}
          <span className="cs-mission-kpi">
            <b>{fmtTime(data.totalTimeS)}</b>
            {data.totalDistanceM > 0
              ? ` · ${fmtDist(data.totalDistanceM)}`
              : ""}
          </span>
          <span className="cs-mission-kpi">
            <b>{(data.totalEnergyWh / 1000).toFixed(2)} kWh</b>
          </span>
          <span className="cs-mission-kpi">
            Peak <b>{data.peakMotorTempC.toFixed(0)}°C</b>
          </span>
          {data.energyStore !== "fuel" && (
            <span className="cs-mission-kpi">
              Min <b>{data.minVoltageV.toFixed(0)}V</b> ·{" "}
              <b>{data.minSocPct.toFixed(0)}%</b> SoC
            </span>
          )}
          {data.energyStore !== "battery" && (
            <span className="cs-mission-kpi">
              Burn <b>{data.fuelBurnedKg.toFixed(2)} kg</b>
            </span>
          )}
        </div>
        {onChangeSpec && (
          <div
            className="cs-mission-store"
            role="group"
            aria-label="Energy store"
          >
            {(["battery", "hybrid", "fuel"] as const).map((st) => (
              <button
                key={st}
                type="button"
                className="cs-matrix-filter"
                aria-pressed={spec.energyStore === st}
                onClick={() => setStore(st)}
              >
                {st === "battery"
                  ? "Battery"
                  : st === "hybrid"
                    ? "Hybrid"
                    : "Fuel"}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Left-to-Right Chained Segment Strip */}
      <div className="cs-mission-strip">
        {data.segments.map((seg, i) => (
          <div key={seg.id} className="cs-mission-chain-item">
            <button
              type="button"
              className="cs-mission-seg"
              data-pass={seg.pass ? "true" : "false"}
              data-kind={seg.kind}
              data-selected={selectedSeg === seg.id ? "true" : undefined}
              onClick={() =>
                setSelectedSeg((cur) => (cur === seg.id ? null : seg.id))
              }
            >
              <div className="cs-mission-seg-top">
                <span className="cs-mission-seg-kind">
                  {seg.kind.toUpperCase()}
                </span>
                <span
                  className={`cs-mission-seg-dur${onChangeSpec ? " cs-mission-scrub" : ""}`}
                  data-mission-scrub={seg.id}
                  data-scrubbing={dragSeg?.id === seg.id ? "true" : undefined}
                  title={
                    onChangeSpec
                      ? "Drag horizontally to scrub segment range/duration live"
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (!onChangeSpec) return;
                    const raw = spec.segments.find((s) => s.id === seg.id);
                    if (!raw) return;
                    const isDist = (raw.distanceM ?? 0) > 0;
                    const baseVal = isDist
                      ? raw.distanceM!
                      : Math.max(5, raw.durationS ?? 30);
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDragSeg({
                      id: seg.id,
                      startX: e.clientX,
                      baseVal,
                      isDist,
                      previewVal: baseVal,
                    });
                  }}
                  onPointerMove={(e) => {
                    if (!dragSeg || dragSeg.id !== seg.id) return;
                    e.stopPropagation();
                    const dx = e.clientX - dragSeg.startX;
                    const scaleFactor = Math.exp(dx / 120);
                    const nextVal = dragSeg.isDist
                      ? Math.max(
                          500,
                          Math.min(
                            200_000,
                            Math.round(
                              (dragSeg.baseVal * scaleFactor) / 185.2,
                            ) * 185.2,
                          ),
                        )
                      : Math.max(
                          5,
                          Math.min(
                            7200,
                            Math.round((dragSeg.baseVal * scaleFactor) / 5) * 5,
                          ),
                        );
                    setDragSeg((cur) =>
                      cur ? { ...cur, previewVal: nextVal } : cur,
                    );
                  }}
                  onPointerUp={(e) => {
                    if (!dragSeg || dragSeg.id !== seg.id) return;
                    e.stopPropagation();
                    if (
                      onChangeSpec &&
                      Math.abs(dragSeg.previewVal - dragSeg.baseVal) > 1e-6
                    ) {
                      onChangeSpec(activeSpec);
                    }
                    setDragSeg(null);
                  }}
                  onPointerCancel={() => setDragSeg(null)}
                  onClick={(e) => e.stopPropagation()}
                >
                  {seg.distanceM > 0
                    ? fmtDist(seg.distanceM)
                    : fmtTime(seg.durationS)}
                </span>
              </div>
              <div className="cs-mission-seg-name">{seg.name}</div>
              <div className="cs-mission-seg-metrics">
                <span>{seg.peakPowerKw.toFixed(1)} kW</span>
                <span>
                  {seg.startMassKg.toFixed(0)}
                  {Math.abs(seg.endMassKg - seg.startMassKg) >= 0.4
                    ? `→${seg.endMassKg.toFixed(0)}`
                    : ""}{" "}
                  kg
                </span>
              </div>
              <div className="cs-mission-seg-foot">
                <span
                  data-warn={
                    seg.violations.some(
                      (v) => v.kind === "soc" || v.kind === "fuel",
                    )
                      ? "true"
                      : undefined
                  }
                >
                  {seg.endSocPct.toFixed(0)}%
                </span>
                {data.energyStore !== "fuel" && (
                  <span
                    data-warn={
                      seg.violations.some(
                        (v) => v.kind === "voltage" || v.kind === "collapse",
                      )
                        ? "true"
                        : undefined
                    }
                  >
                    {seg.minVoltageV.toFixed(0)}V
                  </span>
                )}
                <span
                  data-warn={
                    seg.violations.some((v) => v.kind === "thermal")
                      ? "true"
                      : undefined
                  }
                >
                  {seg.peakMotorTempC.toFixed(0)}°C
                </span>
              </div>
            </button>
            {i < data.segments.length - 1 && (
              <span className="cs-mission-arrow" aria-hidden="true">
                →
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Multi-trace Transient Waveform SVG */}
      <div className="cs-mission-chart-wrap">
        <div className="cs-mission-legend">
          <button
            type="button"
            className="cs-mission-trace-pill"
            data-trace="soc"
            aria-pressed={traces.soc}
            onClick={() => toggleTrace("soc")}
          >
            ● {data.energyStore === "fuel" ? "Fuel %" : "SoC %"}
          </button>
          {data.energyStore !== "fuel" && (
            <button
              type="button"
              className="cs-mission-trace-pill"
              data-trace="voltage"
              aria-pressed={traces.voltage}
              onClick={() => toggleTrace("voltage")}
            >
              ● Bus V
            </button>
          )}
          <button
            type="button"
            className="cs-mission-trace-pill"
            data-trace="temp"
            aria-pressed={traces.temp}
            onClick={() => toggleTrace("temp")}
          >
            ● Motor °C
          </button>
          <button
            type="button"
            className="cs-mission-trace-pill"
            data-trace="mass"
            aria-pressed={traces.mass}
            onClick={() => toggleTrace("mass")}
          >
            ● Mass kg
          </button>
          {activeSample && activeSeg && (
            <span className="cs-mission-readout">
              <b>{activeSeg.name}</b> @ {fmtTime(activeSample.tS)} ·{" "}
              {activeSample.socPct.toFixed(1)}% ·{" "}
              {data.energyStore !== "fuel"
                ? `${activeSample.voltageV.toFixed(1)}V · `
                : ""}
              {activeSample.motorTempC.toFixed(1)}°C ·{" "}
              {activeSample.massKg.toFixed(1)}kg
            </span>
          )}
        </div>

        <svg
          className="cs-mission-svg"
          viewBox={`0 0 ${W} ${H}`}
          onMouseMove={(e) => {
            if (!samples.length) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            const targetT = Math.max(
              0,
              Math.min(totalT, ((relX - padL) / plotW) * totalT),
            );
            let best = 0;
            let bestDist = Infinity;
            for (let i = 0; i < samples.length; i++) {
              const d = Math.abs(samples[i].tS - targetT);
              if (d < bestDist) {
                bestDist = d;
                best = i;
              }
            }
            setHoverIdx(best);
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Segment bands */}
          {data.segments.map((seg, i) => {
            const x1 = xOf(seg.startS);
            const x2 = xOf(seg.endS);
            const isSel = selectedSeg === seg.id;
            return (
              <g key={seg.id}>
                <rect
                  x={x1}
                  y={padT}
                  width={Math.max(1, x2 - x1)}
                  height={plotH}
                  fill={
                    !seg.pass
                      ? "rgba(239, 68, 68, 0.12)"
                      : isSel
                        ? "rgba(56, 189, 248, 0.14)"
                        : i % 2 === 0
                          ? "rgba(148, 163, 184, 0.05)"
                          : "transparent"
                  }
                />
                {i > 0 && (
                  <line
                    x1={x1}
                    y1={padT}
                    x2={x1}
                    y2={padT + plotH}
                    stroke="rgba(148, 163, 184, 0.25)"
                    strokeDasharray="2 3"
                  />
                )}
                {x2 - x1 > 44 && (
                  <text
                    x={(x1 + x2) / 2}
                    y={H - 6}
                    textAnchor="middle"
                    className="cs-mission-axis-lbl"
                  >
                    {seg.name.split(" ")[0]}
                  </text>
                )}
              </g>
            );
          })}

          {/* Redline thresholds */}
          {traces.temp && (
            <line
              x1={padL}
              y1={yNorm(data.limits.maxTempC, tMin, tMax)}
              x2={padL + plotW}
              y2={yNorm(data.limits.maxTempC, tMin, tMax)}
              stroke="#f59e0b"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity="0.7"
            />
          )}
          {traces.voltage && data.energyStore !== "fuel" && (
            <line
              x1={padL}
              y1={yNorm(data.limits.minVoltageV, vMin, vMax)}
              x2={padL + plotW}
              y2={yNorm(data.limits.minVoltageV, vMin, vMax)}
              stroke="#38bdf8"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity="0.65"
            />
          )}
          {traces.soc && data.energyStore !== "fuel" && (
            <line
              x1={padL}
              y1={yNorm(data.limits.minSocPct, 0, 100)}
              x2={padL + plotW}
              y2={yNorm(data.limits.minSocPct, 0, 100)}
              stroke="#10b981"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity="0.65"
            />
          )}

          {/* Traces */}
          {traces.mass && (
            <path
              d={massPath}
              fill="none"
              stroke="#a78bfa"
              strokeWidth="1.6"
              strokeLinejoin="round"
              opacity="0.85"
            />
          )}
          {traces.soc && (
            <path
              d={socPath}
              fill="none"
              stroke="#10b981"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}
          {traces.voltage && data.energyStore !== "fuel" && (
            <path
              d={voltPath}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          )}
          {traces.temp && (
            <path
              d={tempPath}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}

          {/* Axis labels */}
          <text x={4} y={padT + 8} className="cs-mission-axis-lbl">
            100%
          </text>
          <text x={4} y={padT + plotH} className="cs-mission-axis-lbl">
            0%
          </text>

          {/* Hover crosshair */}
          {activeSample && (
            <line
              x1={xOf(activeSample.tS)}
              y1={padT}
              x2={xOf(activeSample.tS)}
              y2={padT + plotH}
              stroke="var(--ink-strong, #e2e8f0)"
              strokeWidth="1"
              opacity="0.7"
            />
          )}
        </svg>
      </div>

      {/* Limit violation banner + In-context Bottleneck Fix Chip */}
      {data.violations.length > 0 && (
        <div className="cs-mission-alerts" role="alert">
          {data.violations.slice(0, 3).map((v, idx) => (
            <div key={idx} className="cs-mission-alert-row">
              <strong>{v.kind.toUpperCase()}:</strong> {v.message}
            </div>
          ))}
          {onChangeSpec && spec.energyStore === "battery" && (
            <div className="cs-fix-strip">
              <button
                type="button"
                className="cs-fix-chip"
                onClick={() => setStore("hybrid")}
              >
                ⚡ Fix: Switch to Series Hybrid
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
