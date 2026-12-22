import { useContext, useMemo, useRef, useState } from "react";
import { Zap } from "lucide-react";
import type { Page } from "../document";
import {
  evaluateBlueprint,
  type BlueprintSpec,
  type ParametricDragProp,
} from "../parametricBlueprint";
import { SearchActions } from "./CanvasSearch";

type Props = {
  page: Page;
  spec: BlueprintSpec;
  onChangeSpec?: (next: BlueprintSpec) => void;
};

/** Live 2D Parametric CAD Blueprint & Packaging Envelope card rendered on the canvas.
 * Supports generic declarative 2D shapes + clearances ("parametric") as well as
 * built-in "aircraft-top" and "beam-section" presets, with bidirectional drag handles
 * and ghosted baseline overlays when comparing corner-case scenarios. */
export function CanvasBlueprintCard({ page, spec, onChangeSpec }: Props) {
  const actions = useContext(SearchActions);
  const liveTrial = actions?.liveTrial;
  const baselinePage = actions?.baselinePage;
  const highlightedId = actions?.highlightedId;
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<{
    kind: "rotor" | "beam-w" | "beam-h" | "parametric";
    label: string;
    cxSvg: number;
    cySvg: number;
    scale: number;
    rotorCount?: number;
    varId?: string;
    prop?: ParametricDragProp;
    unitScale?: number;
    originX?: number;
    originY?: number;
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

  const baselineEval = useMemo(() => {
    if (!baselinePage) return null;
    try {
      return evaluateBlueprint(baselinePage, spec);
    } catch {
      return null;
    }
  }, [baselinePage, spec]);

  if (!evaluation.data) {
    return (
      <div className="cs-crossover-err">
        {evaluation.error || "Blueprint unavailable."}
      </div>
    );
  }

  const data = evaluation.data;

  if (data.preset === "parametric" && data.parametric) {
    const pm = data.parametric;
    const basePm = baselineEval?.parametric;
    const W = 540;
    const H = 228;
    const worldW =
      Math.max(
        pm.totalWidth,
        basePm?.totalWidth ?? 0,
        pm.envelope?.width ?? 0,
      ) * 1.24;
    const worldH =
      Math.max(
        pm.totalHeight,
        basePm?.totalHeight ?? 0,
        pm.envelope?.height ?? 0,
      ) * 1.3;
    const scale = Math.min(
      (W - 44) / Math.max(1e-3, worldW),
      (H - 36) / Math.max(1e-3, worldH),
    );
    const cx = W / 2;
    const cy = H / 2 + 4;
    const px = (u: number) => cx + u * scale;
    const py = (u: number) => cy + u * scale;
    const len = (u: number) => u * scale;
    const gridStep = Math.max(14, Math.min(36, len(Math.max(1, worldW / 12))));
    const anyDrag = pm.shapes.some((s) => s.dragVarId && s.dragProp);

    return (
      <div
        className="cs-blueprint"
        role="region"
        aria-label="Declarative parametric 2D blueprint"
        data-blueprint-card=""
        data-blueprint-preset="parametric"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cs-mission-head">
          <div className="cs-mission-status">
            <span
              className="cs-mission-badge"
              data-pass={data.pass ? "true" : "false"}
            >
              {data.pass ? "✓ Clearances OK" : "✗ Clearance Clash"}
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
            {basePm && (
              <span
                className="cs-ghost-pill"
                data-baseline-ghost=""
                title="Dashed outline shows Baseline scenario geometry"
              >
                ◌ Ghost: Baseline
              </span>
            )}
            <span className="cs-mission-kpi">
              Span{" "}
              <b>
                {pm.totalWidth.toFixed(1)} × {pm.totalHeight.toFixed(1)}{" "}
                {pm.unitLabel}
              </b>
            </span>
            <span className="cs-mission-kpi">
              <b>{pm.shapes.length}</b> parts · <b>{pm.clearances.length}</b>{" "}
              checks
            </span>
          </div>
        </div>

        <svg
          ref={svgRef}
          className="cs-blueprint-svg"
          viewBox={`0 0 ${W} ${H}`}
          aria-label={`Parametric 2D geometry (${pm.totalWidth.toFixed(1)} by ${pm.totalHeight.toFixed(1)} ${pm.unitLabel})`}
          onPointerMove={(e) => {
            if (
              !dragging ||
              dragging.kind !== "parametric" ||
              !dragging.varId ||
              !dragging.prop ||
              !actions?.broadcastTrial
            )
              return;
            const pt = clientToSvg(e.clientX, e.clientY, W, H);
            if (!pt) return;
            const uScale = dragging.unitScale || 1;
            let worldVal = 0;
            if (dragging.prop === "x") {
              worldVal = (pt.x - (dragging.originX ?? cx)) / dragging.scale;
            } else if (dragging.prop === "y") {
              worldVal = (pt.y - (dragging.originY ?? cy)) / dragging.scale;
            } else if (dragging.prop === "width") {
              worldVal =
                Math.max(2, Math.abs(pt.x - dragging.cxSvg) * 2) /
                dragging.scale;
            } else if (dragging.prop === "height") {
              worldVal =
                Math.max(2, Math.abs(pt.y - dragging.cySvg) * 2) /
                dragging.scale;
            } else if (dragging.prop === "radius") {
              worldVal =
                Math.max(
                  2,
                  Math.hypot(pt.x - dragging.cxSvg, pt.y - dragging.cySvg),
                ) / dragging.scale;
            }
            const nextSi = Number((worldVal / uScale).toPrecision(4));
            if (!Number.isFinite(nextSi)) return;
            actions.broadcastTrial({
              source: `2D Blueprint (${dragging.label})`,
              inputs: {
                ...(liveTrial?.inputs ?? {}),
                [dragging.varId]: nextSi,
              },
            });
          }}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
        >
          <defs>
            <pattern
              id="bp-param-grid"
              width={gridStep}
              height={gridStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
                fill="none"
                stroke="rgba(56, 189, 248, 0.08)"
                strokeWidth="0.8"
              />
            </pattern>
          </defs>
          <rect
            x="0"
            y="0"
            width={W}
            height={H}
            fill="url(#bp-param-grid)"
            rx="6"
          />

          {/* Centerlines */}
          <line
            x1={cx}
            y1={10}
            x2={cx}
            y2={H - 10}
            stroke="rgba(148, 163, 184, 0.2)"
            strokeDasharray="4 4"
          />
          <line
            x1={14}
            y1={cy}
            x2={W - 14}
            y2={cy}
            stroke="rgba(148, 163, 184, 0.2)"
            strokeDasharray="4 4"
          />

          {/* Envelope */}
          {pm.envelope && (
            <g>
              <rect
                x={px(-pm.envelope.width / 2)}
                y={py(-pm.envelope.height / 2)}
                width={len(pm.envelope.width)}
                height={len(pm.envelope.height)}
                rx="4"
                fill="none"
                stroke={
                  data.checks
                    .filter(
                      (c) =>
                        c.id &&
                        pm.clearances.some(
                          (cl) => cl.id === c.id && cl.bId === "envelope",
                        ),
                    )
                    .every((c) => c.pass)
                    ? "rgba(52, 211, 153, 0.55)"
                    : "rgba(251, 113, 133, 0.85)"
                }
                strokeWidth="1.3"
                strokeDasharray="6 4"
              />
              <text
                x={px(pm.envelope.width / 2) - 4}
                y={py(-pm.envelope.height / 2) - 4}
                textAnchor="end"
                className="cs-bp-dim"
                fill="#94a3b8"
              >
                {pm.envelope.label} {pm.envelope.width.toFixed(0)}×
                {pm.envelope.height.toFixed(0)} {pm.unitLabel}
              </text>
            </g>
          )}

          {/* Ghosted Baseline Silhouette (when viewing a corner scenario) */}
          {basePm && (
            <g className="cs-bp-ghost-layer" data-bp-ghost="">
              {basePm.shapes.map((gs) =>
                gs.kind === "rect" ? (
                  <rect
                    key={`ghost-${gs.id}`}
                    x={px(gs.x - gs.width / 2)}
                    y={py(gs.y - gs.height / 2)}
                    width={len(gs.width)}
                    height={len(gs.height)}
                    rx="3"
                    transform={
                      Math.abs(gs.rotationDeg) > 1e-6
                        ? `rotate(${gs.rotationDeg}, ${px(gs.x)}, ${py(gs.y)})`
                        : undefined
                    }
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.55)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />
                ) : gs.kind === "polygon" &&
                  gs.points &&
                  gs.points.length >= 3 ? (
                  <polygon
                    key={`ghost-${gs.id}`}
                    points={gs.points
                      .map(
                        (pt) => `${px(pt.x).toFixed(2)},${py(pt.y).toFixed(2)}`,
                      )
                      .join(" ")}
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.55)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />
                ) : (
                  <circle
                    key={`ghost-${gs.id}`}
                    cx={px(gs.x)}
                    cy={py(gs.y)}
                    r={len(gs.radius)}
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.55)"
                    strokeWidth="1.2"
                    strokeDasharray="4 3"
                  />
                ),
              )}
            </g>
          )}

          {/* Active Parametric Shapes */}
          {pm.shapes.map((s) => {
            const rawShape = spec.shapes?.find((rs) => rs.id === s.id);
            const isHighlighted =
              !!highlightedId &&
              !!rawShape &&
              [
                rawShape.xId,
                rawShape.yId,
                rawShape.widthId,
                rawShape.heightId,
                rawShape.radiusId,
                rawShape.rotationDegId,
                rawShape.dragVarId,
              ].includes(highlightedId);
            const stroke = s.collision
              ? "#fb7185"
              : isHighlighted
                ? "#f8fafc"
                : s.color;
            const fill = s.collision
              ? "rgba(251, 113, 133, 0.2)"
              : isHighlighted
                ? "rgba(56, 189, 248, 0.34)"
                : s.role === "keepout"
                  ? "rgba(245, 158, 11, 0.14)"
                  : "rgba(56, 189, 248, 0.16)";
            const canDrag = !!(
              s.dragVarId &&
              s.dragProp &&
              actions?.broadcastTrial
            );
            const sx = px(s.x);
            const sy = py(s.y);
            const isPolygon =
              s.kind === "polygon" && !!s.points && s.points.length >= 3;
            const labelX = isPolygon
              ? px(
                  s.points!.reduce((acc, pt) => acc + pt.x, 0) /
                    s.points!.length,
                )
              : sx;
            const labelY = isPolygon
              ? py(
                  s.points!.reduce((acc, pt) => acc + pt.y, 0) /
                    s.points!.length,
                )
              : sy;
            let hx = sx;
            let hy = sy;
            if (s.kind === "circle") {
              hx = sx + len(s.radius);
              hy = sy;
            } else if (s.dragProp === "height") {
              hx = sx;
              hy = sy - len(s.height / 2);
            } else if (s.dragProp === "width") {
              hx = sx + len(s.width / 2);
              hy = sy;
            }
            if (s.kind === "rect" && Math.abs(s.rotationDeg) > 1e-6) {
              const rad = (s.rotationDeg * Math.PI) / 180;
              const dx = hx - sx;
              const dy = hy - sy;
              hx = sx + dx * Math.cos(rad) - dy * Math.sin(rad);
              hy = sy + dx * Math.sin(rad) + dy * Math.cos(rad);
            }
            const startDrag = (e: React.PointerEvent<SVGElement>) => {
              if (!canDrag) return;
              e.stopPropagation();
              (svgRef.current ?? e.currentTarget).setPointerCapture(
                e.pointerId,
              );
              setDragging({
                kind: "parametric",
                label: s.label,
                cxSvg: sx,
                cySvg: sy,
                scale,
                varId: s.dragVarId,
                prop: s.dragProp,
                unitScale: pm.unitScale,
                originX: cx,
                originY: cy,
              });
            };
            return (
              <g key={s.id}>
                {s.kind === "rect" ? (
                  <rect
                    x={px(s.x - s.width / 2)}
                    y={py(s.y - s.height / 2)}
                    width={len(s.width)}
                    height={len(s.height)}
                    rx="3"
                    transform={
                      Math.abs(s.rotationDeg) > 1e-6
                        ? `rotate(${s.rotationDeg}, ${sx}, ${sy})`
                        : undefined
                    }
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={s.collision || isHighlighted ? "2.4" : "1.5"}
                    strokeDasharray={s.role === "keepout" ? "5 3" : undefined}
                    data-bp-highlighted={isHighlighted ? "true" : undefined}
                  />
                ) : isPolygon ? (
                  <polygon
                    points={s
                      .points!.map(
                        (pt) => `${px(pt.x).toFixed(2)},${py(pt.y).toFixed(2)}`,
                      )
                      .join(" ")}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={s.collision || isHighlighted ? "2.4" : "1.5"}
                    strokeDasharray={s.role === "keepout" ? "5 3" : undefined}
                    data-bp-highlighted={isHighlighted ? "true" : undefined}
                    data-bp-shape-kind="polygon"
                  />
                ) : (
                  <circle
                    cx={sx}
                    cy={sy}
                    r={len(s.radius)}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={s.collision || isHighlighted ? "2.4" : "1.5"}
                    strokeDasharray={s.role === "keepout" ? "5 3" : undefined}
                    data-bp-highlighted={isHighlighted ? "true" : undefined}
                  />
                )}
                <text
                  x={labelX}
                  y={labelY + 3}
                  textAnchor="middle"
                  className="cs-bp-cg-lbl"
                  fill={stroke}
                >
                  {s.label}
                </text>
                {canDrag && (
                  <circle
                    cx={hx}
                    cy={hy}
                    r="5"
                    className="cs-bp-handle"
                    data-bp-drag-shape={s.id}
                    onPointerDown={startDrag}
                  >
                    <title>
                      Drag to scrub {s.label} ({s.dragProp}) live across the
                      canvas
                    </title>
                  </circle>
                )}
              </g>
            );
          })}

          {/* Clearance Dimension Callout Lines (non-interactive so drag handles underneath remain grabbable) */}
          {pm.clearances.map((cl) => (
            <g key={`clr-${cl.id}`} pointerEvents="none">
              <line
                x1={px(cl.ax)}
                y1={py(cl.ay)}
                x2={px(cl.bx)}
                y2={py(cl.by)}
                stroke={cl.pass ? "#34d399" : "#fb7185"}
                strokeWidth="1.4"
                strokeDasharray="3 2"
              />
              <circle
                cx={px(cl.ax)}
                cy={py(cl.ay)}
                r="2.2"
                fill={cl.pass ? "#34d399" : "#fb7185"}
              />
              <circle
                cx={px(cl.bx)}
                cy={py(cl.by)}
                r="2.2"
                fill={cl.pass ? "#34d399" : "#fb7185"}
              />
            </g>
          ))}

          {anyDrag && actions?.broadcastTrial && (
            <text x="12" y="16" className="cs-bp-hint">
              {dragging
                ? `Scrubbing ${dragging.label} live…`
                : "↔ Drag glowing handles to resize/move geometry live"}
            </text>
          )}
        </svg>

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
                (svgRef.current ?? e.currentTarget).setPointerCapture(
                  e.pointerId,
                );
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
                (svgRef.current ?? e.currentTarget).setPointerCapture(
                  e.pointerId,
                );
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
  const baseAc = baselineEval?.aircraft;
  const W = 540;
  const H = 228;
  const worldW =
    Math.max(ac.boxWidthM, ac.totalWidthM, baseAc?.totalWidthM ?? 0) * 1.24;
  const worldH =
    Math.max(ac.boxLengthM, ac.totalLengthM, baseAc?.totalLengthM ?? 0) * 1.28;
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
          {baseAc && (
            <span
              className="cs-ghost-pill"
              data-baseline-ghost=""
              title="Dashed outline shows Baseline scenario geometry"
            >
              ◌ Ghost: Baseline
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
                <Zap size={11} /> Fix: Tilt 2×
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
                <Zap size={11} /> Fit Box ({(ac.totalWidthM + 0.2).toFixed(1)}×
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

        {/* Ghosted Baseline Rotors (when comparing a corner scenario) */}
        {baseAc && (
          <g className="cs-bp-ghost-layer" data-bp-ghost="">
            {baseAc.rotors.map((gr) => (
              <circle
                key={`ghost-${gr.id}`}
                cx={px(gr.xM)}
                cy={py(gr.yM)}
                r={len(gr.radiusM)}
                fill="none"
                stroke="rgba(148, 163, 184, 0.5)"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            ))}
          </g>
        )}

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
            (svgRef.current ?? e.currentTarget).setPointerCapture(e.pointerId);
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
