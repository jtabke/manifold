import { useContext, useMemo, useRef, useState } from "react";
import type { Page } from "../document";
import { evaluateBlueprint, type BlueprintSpec } from "../parametricBlueprint";
import { SearchActions } from "./CanvasSearch";

type Props = {
  page: Page;
  spec: BlueprintSpec;
  onChangeSpec?: (next: BlueprintSpec) => void;
};

/** Live 2D Parametric CAD Blueprint & Packaging Envelope card rendered on the canvas.
 * Updates instantaneously as worksheet variables or subsystem variants change,
 * verifying rotor-to-fuselage clearance, rotor-to-rotor spacing, and transport box fit. */
export function CanvasBlueprintCard({ page, spec, onChangeSpec }: Props) {
  const actions = useContext(SearchActions);
  const liveTrial = actions?.liveTrial;
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<{
    kind: "rotor" | "beam-w" | "beam-h";
    label: string;
    cxSvg: number;
    cySvg: number;
    scale: number;
    rotorCount?: number;
  } | null>(null);

  const clientToSvg = (
    clientX: number,
    clientY: number,
    W: number,
    H: number,
  ) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H,
    };
  };

  const evaluation = useMemo(() => {
    try {
      return {
        data: evaluateBlueprint(page, spec, liveTrial?.inputs),
        error: "",
      };
    } catch (e) {
      return { data: null, error: (e as Error).message };
    }
  }, [page, spec, liveTrial?.inputs]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "Blueprint unavailable."}
      </div>
    );
  }

  const data = evaluation.data;

  if (data.preset === "beam-section" && data.beam) {
    const b = data.beam;
    const W = 420;
    const H = 220;
    const scale = Math.min(180 / b.widthM, 140 / b.heightM);
    const rw = b.widthM * scale;
    const rh = b.heightM * scale;
    const wall = b.wallM * scale;
    const cx = W / 2;
    const cy = H / 2;
    return (
      <div
        className="cs-blueprint"
        role="region"
        aria-label="Parametric beam cross-section blueprint"
        data-blueprint-card=""
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cs-mission-head">
          <div className="cs-mission-status">
            <span
              className="cs-mission-badge"
              data-pass={data.pass ? "true" : "false"}
            >
              {data.pass ? "✓ Section OK" : "✗ Margin Alert"}
            </span>
            <span className="cs-mission-kpi">
              <b>
                {(b.widthM * 1000).toFixed(1)} × {(b.heightM * 1000).toFixed(1)}{" "}
                mm
              </b>
            </span>
            <span className="cs-mission-kpi">
              I = <b>{(b.momentOfInertiaMm4 / 1e4).toFixed(1)} cm⁴</b>
            </span>
            {b.safetyFactor !== null && (
              <span className="cs-mission-kpi">
                SF <b>{b.safetyFactor.toFixed(2)}×</b>
              </span>
            )}
          </div>
        </div>
        <svg
          ref={svgRef}
          className="cs-blueprint-svg"
          viewBox={`0 0 ${W} ${H}`}
          onPointerMove={(e) => {
            if (!dragging || !actions?.broadcastTrial) return;
            const pt = clientToSvg(e.clientX, e.clientY, W, H);
            if (!pt) return;
            if (dragging.kind === "beam-w" && spec.widthId) {
              const halfM = Math.max(
                0.008,
                Math.min(0.4, Math.abs(pt.x - dragging.cxSvg) / dragging.scale),
              );
              const nextW = Number((halfM * 2).toPrecision(3));
              actions.broadcastTrial({
                source: "2D CAD Blueprint",
                inputs: { ...(liveTrial?.inputs ?? {}), [spec.widthId]: nextW },
              });
            } else if (dragging.kind === "beam-h" && spec.heightId) {
              const halfM = Math.max(
                0.01,
                Math.min(0.6, Math.abs(pt.y - dragging.cySvg) / dragging.scale),
              );
              const nextH = Number((halfM * 2).toPrecision(3));
              actions.broadcastTrial({
                source: "2D CAD Blueprint",
                inputs: {
                  ...(liveTrial?.inputs ?? {}),
                  [spec.heightId]: nextH,
                },
              });
            }
          }}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
        >
          <line
            x1={cx - rw * 0.8}
            y1={cy}
            x2={cx + rw * 0.8}
            y2={cy}
            stroke="#38bdf8"
            strokeDasharray="4 3"
            opacity="0.55"
          />
          <rect
            x={cx - rw / 2}
            y={cy - rh / 2}
            width={rw}
            height={rh}
            rx="3"
            fill="rgba(56, 189, 248, 0.25)"
            stroke="#38bdf8"
            strokeWidth="2"
          />
          <rect
            x={cx - rw / 2 + wall}
            y={cy - rh / 2 + wall}
            width={Math.max(0, rw - 2 * wall)}
            height={Math.max(0, rh - 2 * wall)}
            rx="2"
            fill="var(--canvas-bg, #0d1117)"
            stroke="#38bdf8"
            strokeWidth="1.2"
            opacity="0.85"
          />
          {spec.widthId && actions?.broadcastTrial && (
            <circle
              cx={cx + rw / 2}
              cy={cy}
              r="5.5"
              className="cs-bp-handle"
              data-bp-drag-beam="width"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging({
                  kind: "beam-w",
                  label: "Width",
                  cxSvg: cx,
                  cySvg: cy,
                  scale,
                });
              }}
            >
              <title>Drag horizontally to resize beam width live</title>
            </circle>
          )}
          {spec.heightId && actions?.broadcastTrial && (
            <circle
              cx={cx}
              cy={cy - rh / 2}
              r="5.5"
              className="cs-bp-handle"
              data-bp-drag-beam="height"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging({
                  kind: "beam-h",
                  label: "Height",
                  cxSvg: cx,
                  cySvg: cy,
                  scale,
                });
              }}
            >
              <title>Drag vertically to resize beam height live</title>
            </circle>
          )}
          <text
            x={cx}
            y={cy + rh / 2 + 16}
            textAnchor="middle"
            className="cs-bp-dim"
          >
            w = {(b.widthM * 1000).toFixed(1)} mm
          </text>
          <text x={cx + rw / 2 + 10} y={cy + 4} className="cs-bp-dim">
            h = {(b.heightM * 1000).toFixed(1)} mm
          </text>
        </svg>
      </div>
    );
  }

  const ac = data.aircraft!;
  const W = 540;
  const H = 228;
  const worldW = Math.max(ac.boxWidthM, ac.totalWidthM) * 1.24;
  const worldH = Math.max(ac.boxLengthM, ac.totalLengthM) * 1.28;
  const scale = Math.min((W - 40) / worldW, (H - 34) / worldH);
  const cx = W / 2;
  const cy = H / 2 + 4;
  const px = (m: number) => cx + m * scale;
  const py = (m: number) => cy + m * scale;
  const len = (m: number) => m * scale;

  const boxFit = data.checks.find((c) => c.id === "chk-box")?.pass ?? true;

  return (
    <div
      className="cs-blueprint"
      role="region"
      aria-label="Parametric 2D aircraft blueprint"
      data-blueprint-card=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="cs-mission-head">
        <div className="cs-mission-status">
          <span
            className="cs-mission-badge"
            data-pass={data.pass ? "true" : "false"}
          >
            {data.pass ? "✓ Envelope & Clearance OK" : "✗ Geometric Clash"}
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
            Span <b>{ac.wingspanM.toFixed(2)} m</b>
          </span>
          <span className="cs-mission-kpi">
            Rotor Ø <b>{ac.rotorDiameterM.toFixed(2)} m</b> ({ac.rotorCount}×)
          </span>
          <span className="cs-mission-kpi">
            MTOW <b>{ac.grossMassKg.toFixed(1)} kg</b>
          </span>
        </div>
        {onChangeSpec && (
          <div
            className="cs-mission-store"
            role="group"
            aria-label="Rotor layout"
          >
            {([2, 4, 6] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                className="cs-matrix-filter"
                aria-pressed={ac.rotorCount === cnt}
                onClick={() => onChangeSpec({ ...spec, rotorCount: cnt })}
              >
                {cnt === 2 ? "Tilt 2×" : cnt === 4 ? "Quad 4×" : "Hex 6×"}
              </button>
            ))}
            {!data.pass && ac.rotorCount !== 2 && (
              <button
                type="button"
                className="cs-fix-chip"
                onClick={() => onChangeSpec({ ...spec, rotorCount: 2 })}
              >
                ⚡ Fix: Tilt 2×
              </button>
            )}
            {!data.pass && !boxFit && (
              <button
                type="button"
                className="cs-fix-chip"
                onClick={() =>
                  onChangeSpec({
                    ...spec,
                    boxWidthM: Math.ceil((ac.totalWidthM + 0.2) * 10) / 10,
                    boxLengthM: Math.ceil((ac.totalLengthM + 0.2) * 10) / 10,
                  })
                }
              >
                ⚡ Fit Box ({(ac.totalWidthM + 0.2).toFixed(1)}×
                {(ac.totalLengthM + 0.2).toFixed(1)} m)
              </button>
            )}
          </div>
        )}
      </div>

      <svg
        ref={svgRef}
        className="cs-blueprint-svg"
        viewBox={`0 0 ${W} ${H}`}
        aria-label={`Top-down CAD blueprint (${ac.totalWidthM.toFixed(2)}m by ${ac.totalLengthM.toFixed(2)}m)`}
        onPointerMove={(e) => {
          if (
            !dragging ||
            dragging.kind !== "rotor" ||
            !spec.diskAreaId ||
            !actions?.broadcastTrial
          )
            return;
          const pt = clientToSvg(e.clientX, e.clientY, W, H);
          if (!pt) return;
          const radM = Math.max(
            0.35,
            Math.min(
              2.6,
              Math.hypot(pt.x - dragging.cxSvg, pt.y - dragging.cySvg) /
                dragging.scale,
            ),
          );
          const count = dragging.rotorCount ?? ac.rotorCount;
          const nextArea = Number(
            (count * Math.PI * radM * radM).toPrecision(4),
          );
          actions.broadcastTrial({
            source: "2D CAD Blueprint",
            inputs: {
              ...(liveTrial?.inputs ?? {}),
              [spec.diskAreaId]: nextArea,
            },
          });
        }}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      >
        <defs>
          <pattern
            id="bp-grid"
            width={Math.max(12, len(0.5))}
            height={Math.max(12, len(0.5))}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${Math.max(12, len(0.5))} 0 L 0 0 0 ${Math.max(12, len(0.5))}`}
              fill="none"
              stroke="rgba(56, 189, 248, 0.08)"
              strokeWidth="0.8"
            />
          </pattern>
        </defs>
        <rect x="0" y="0" width={W} height={H} fill="url(#bp-grid)" rx="6" />

        {/* Transport Box Envelope */}
        <rect
          x={px(-ac.boxWidthM / 2)}
          y={py(-ac.boxLengthM / 2)}
          width={len(ac.boxWidthM)}
          height={len(ac.boxLengthM)}
          rx="4"
          fill="none"
          stroke={
            boxFit ? "rgba(52, 211, 153, 0.55)" : "rgba(251, 113, 133, 0.8)"
          }
          strokeWidth="1.2"
          strokeDasharray="6 4"
        />
        <text
          x={px(ac.boxWidthM / 2) - 4}
          y={py(-ac.boxLengthM / 2) - 4}
          textAnchor="end"
          className="cs-bp-dim"
          fill={boxFit ? "#34d399" : "#fb7185"}
        >
          Box {ac.boxWidthM.toFixed(1)}×{ac.boxLengthM.toFixed(1)} m
        </text>

        {/* Centerlines */}
        <line
          x1={cx}
          y1={12}
          x2={cx}
          y2={H - 12}
          stroke="rgba(148, 163, 184, 0.22)"
          strokeDasharray="4 4"
        />
        <line
          x1={16}
          y1={cy}
          x2={W - 16}
          y2={cy}
          stroke="rgba(148, 163, 184, 0.22)"
          strokeDasharray="4 4"
        />

        {/* Main Wing Planform (for Tilt 2x & Quad 4x) */}
        {ac.rotorCount !== 6 && (
          <path
            d={`M ${px(-ac.wingspanM / 2).toFixed(1)} ${py(-ac.wingChordM * 0.25).toFixed(1)}
                L ${px(ac.wingspanM / 2).toFixed(1)} ${py(-ac.wingChordM * 0.25).toFixed(1)}
                L ${px(ac.wingspanM / 2).toFixed(1)} ${py(ac.wingChordM * 0.45).toFixed(1)}
                L ${px(ac.fuselageWidthM / 2).toFixed(1)} ${py(ac.wingChordM * 0.72).toFixed(1)}
                L ${px(-ac.fuselageWidthM / 2).toFixed(1)} ${py(ac.wingChordM * 0.72).toFixed(1)}
                L ${px(-ac.wingspanM / 2).toFixed(1)} ${py(ac.wingChordM * 0.45).toFixed(1)} Z`}
            fill="rgba(56, 189, 248, 0.16)"
            stroke="#38bdf8"
            strokeWidth="1.5"
          />
        )}

        {/* Booms connecting rotors to fuselage */}
        {ac.rotors.map((r) => (
          <line
            key={`boom-${r.id}`}
            x1={cx}
            y1={cy}
            x2={px(r.xM)}
            y2={py(r.yM)}
            stroke="rgba(148, 163, 184, 0.45)"
            strokeWidth="2.2"
          />
        ))}

        {/* Fuselage & Payload Bay */}
        <rect
          x={px(-ac.fuselageWidthM / 2)}
          y={py(-ac.fuselageLengthM / 2)}
          width={len(ac.fuselageWidthM)}
          height={len(ac.fuselageLengthM)}
          rx={len(ac.fuselageWidthM * 0.42)}
          fill="rgba(30, 41, 59, 0.9)"
          stroke="#94a3b8"
          strokeWidth="1.6"
        />
        {/* Payload cargo bay hatch */}
        <rect
          x={px(-ac.fuselageWidthM * 0.34)}
          y={py(-ac.fuselageLengthM * 0.2)}
          width={len(ac.fuselageWidthM * 0.68)}
          height={len(ac.fuselageLengthM * 0.38)}
          rx="3"
          fill="rgba(251, 191, 36, 0.18)"
          stroke="#fbbf24"
          strokeWidth="1"
          strokeDasharray="3 2"
        />
        <text x={cx} y={cy + 3} textAnchor="middle" className="cs-bp-cg-lbl">
          {ac.payloadMassKg.toFixed(0)} kg
        </text>

        {/* Horizontal Tailplane */}
        <rect
          x={px(-ac.wingspanM * 0.18)}
          y={py(ac.fuselageLengthM * 0.42)}
          width={len(ac.wingspanM * 0.36)}
          height={len(0.22)}
          rx="2"
          fill="rgba(56, 189, 248, 0.15)"
          stroke="#38bdf8"
          strokeWidth="1.1"
        />

        {/* Swept Rotor Disks (interactive bidirectional rim drag when diskAreaId is bound) */}
        {ac.rotors.map((r) => {
          const stroke = r.collision ? "#fb7185" : "#38bdf8";
          const fill = r.collision
            ? "rgba(251, 113, 133, 0.18)"
            : "rgba(56, 189, 248, 0.12)";
          const canDragRotor = !!(spec.diskAreaId && actions?.broadcastTrial);
          const rcx = px(r.xM);
          const rcy = py(r.yM);
          const rPx = len(r.radiusM);
          const handleX = rcx + (r.xM >= 0 ? rPx : -rPx);
          const startRotorDrag = (e: React.PointerEvent<SVGElement>) => {
            if (!canDragRotor) return;
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging({
              kind: "rotor",
              label: r.id,
              cxSvg: rcx,
              cySvg: rcy,
              scale,
              rotorCount: ac.rotorCount,
            });
          };
          return (
            <g key={r.id}>
              <circle
                cx={rcx}
                cy={rcy}
                r={rPx}
                fill={fill}
                stroke={stroke}
                strokeWidth={r.collision ? "2" : "1.4"}
                strokeDasharray={r.collision ? "4 2" : "5 3"}
              />
              {canDragRotor && (
                <>
                  <circle
                    cx={rcx}
                    cy={rcy}
                    r={rPx}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="12"
                    className="cs-bp-drag-ring"
                    onPointerDown={startRotorDrag}
                  >
                    <title>
                      Drag rotor rim to resize Disk Area live across the canvas
                    </title>
                  </circle>
                  <circle
                    cx={handleX}
                    cy={rcy}
                    r="4.8"
                    className="cs-bp-handle"
                    data-bp-drag-rotor={r.id}
                    onPointerDown={startRotorDrag}
                  >
                    <title>
                      Drag {r.id} rim to resize Disk Area (
                      {ac.diskAreaM2.toFixed(1)} m²)
                    </title>
                  </circle>
                </>
              )}
              <circle cx={rcx} cy={rcy} r="3.2" fill={stroke} />
              <text
                x={rcx}
                y={rcy - rPx + 11}
                textAnchor="middle"
                className="cs-bp-dim"
                fill={stroke}
              >
                {r.id}
              </text>
            </g>
          );
        })}
        {spec.diskAreaId && actions?.broadcastTrial && (
          <text x="12" y="16" className="cs-bp-hint">
            {dragging
              ? `Resizing Disk Area → ${ac.diskAreaM2.toFixed(2)} m²`
              : "↔ Drag rotor rim to resize physics live"}
          </text>
        )}

        {/* Overall Width Dimension Line */}
        <line
          x1={px(-ac.totalWidthM / 2)}
          y1={H - 12}
          x2={px(ac.totalWidthM / 2)}
          y2={H - 12}
          stroke="#94a3b8"
          strokeWidth="1"
        />
        <text x={cx} y={H - 15} textAnchor="middle" className="cs-bp-dim">
          Overall {ac.totalWidthM.toFixed(2)} m × {ac.totalLengthM.toFixed(2)} m
          · Disk Area {ac.diskAreaM2.toFixed(1)} m²
        </text>
      </svg>

      {/* Geometric Packaging & Clearance Checks */}
      <div className="cs-bp-checks">
        {data.checks.map((c) => (
          <div
            key={c.id}
            className="cs-bp-check"
            data-pass={c.pass ? "true" : "false"}
            title={c.message}
          >
            <span>
              {c.pass ? "✓" : "✕"} {c.label}
            </span>
            <b>{c.message}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
