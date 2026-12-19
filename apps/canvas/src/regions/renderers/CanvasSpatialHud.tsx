import { useEffect, useMemo, useState } from "react";
import { branchDeltaPills, branchDeltas } from "../branchDeltas";
import { positions, project, type Page } from "../document";
import { resolveSearchPanel } from "../searchPanel";
import type { CanvasLink } from "./LinkedProbe";
import type { SizingClosureResult } from "../sizingClosure";
import { fmt } from "./designFormatting";

export type BranchPeel = {
  sourceId: string;
  title: string;
  origin: { x: number; y: number; width: number; height: number };
  at: { x: number; y: number };
};

type Props = {
  page: Page;
  probes: Map<string, CanvasLink>;
  selectedId?: string;
  hoveredId?: string;
  pinnedPair?: [string, string];
  altHeld: boolean;
  peel?: BranchPeel;
  closure?: SizingClosureResult;
  onApplyClosure?: () => void;
  onPinClosure?: () => void;
  onToggleClosure?: (id: string) => void;
  onRemoveClosure?: (id: string) => void;
  onDismissClosure?: () => void;
  socketWire?: { x1: number; y1: number; x2: number; y2: number };
};

/** Figma-style spatial instrumentation rendered directly on the canvas paper:
 * 1. Alt+Hover or Shift-selected delta redlines between search plots.
 * 2. Alt+Drag live ghost branch card tethered to its source plot.
 * 3. Live implicit sizing closure feedback loop between guess and balance equations. */
export function CanvasSpatialHud({
  page,
  probes,
  selectedId,
  hoveredId,
  pinnedPair,
  altHeld,
  peel,
  closure,
  onApplyClosure,
  onPinClosure,
  onToggleClosure,
  onRemoveClosure,
  onDismissClosure,
  socketWire,
}: Props) {
  const [localHover, setLocalHover] = useState<string>();
  useEffect(() => {
    if (!altHeld) {
      setLocalHover(undefined);
      return;
    }
    const onOver = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      const regionId = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        "[data-region-id]",
      )?.dataset.regionId;
      const next = regionId && probes.has(regionId) ? regionId : undefined;
      setLocalHover((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("pointerover", onOver, { passive: true });
    return () => window.removeEventListener("pointerover", onOver);
  }, [altHeld, probes]);
  const effectiveHover = hoveredId ?? localHover;
  const redline = useMemo(() => {
    if (peel) return;
    const pair: [string, string] | undefined =
      altHeld && selectedId && effectiveHover && selectedId !== effectiveHover
        ? [selectedId, effectiveHover]
        : pinnedPair && pinnedPair[0] !== pinnedPair[1]
          ? pinnedPair
          : undefined;
    if (!pair) return;
    const [fromId, toId] = pair;
    const aRegion = page.regions.find((r) => r.id === fromId);
    const bRegion = page.regions.find((r) => r.id === toId);
    const aView = aRegion?.liveView;
    const bView = bRegion?.liveView;
    if (!aView || !bView) return;
    const aPanel = aView.panels.find((p) => p.kind === "search");
    const bPanel = bView.panels.find((p) => p.kind === "search");
    if (aPanel?.kind !== "search" || bPanel?.kind !== "search") return;
    const aPos = page.layout[fromId];
    const bPos = page.layout[toId];
    if (!aPos || !bPos) return;

    const acx = aPos.x + aView.width / 2;
    const acy = aPos.y + aView.height / 2;
    const bcx = bPos.x + bView.width / 2;
    const bcy = bPos.y + bView.height / 2;
    const dx = bcx - acx;
    const dy = bcy - acy;

    let x1: number, y1: number, x2: number, y2: number;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const right = dx >= 0;
      x1 = right ? aPos.x + aView.width : aPos.x;
      x2 = right ? bPos.x : bPos.x + bView.width;
      y1 = (acy + bcy) / 2;
      y2 = y1;
    } else {
      const down = dy >= 0;
      y1 = down ? aPos.y + aView.height : aPos.y;
      y2 = down ? bPos.y : bPos.y + bView.height;
      x1 = (acx + bcx) / 2;
      x2 = x1;
    }

    const aProbe = probes.get(fromId);
    const bProbe = probes.get(toId);
    const metrics: { text: string; tone?: "good" | "warn" | "accent" }[] = [];

    if (
      aProbe?.score != null &&
      bProbe?.score != null &&
      aProbe.goal.id === bProbe.goal.id &&
      aProbe.goal.mode === bProbe.goal.mode
    ) {
      const diff = bProbe.score - aProbe.score;
      const better = aProbe.goal.mode === "max" ? diff > 0 : diff < 0;
      metrics.push({
        text: `Δ ${diff > 0 ? "+" : ""}${fmt(Number(diff.toPrecision(4)))}${aProbe.unit ? " " + aProbe.unit : ""}`,
        tone: diff === 0 ? "accent" : better ? "good" : "warn",
      });
    }
    if (
      aProbe?.passCount !== undefined &&
      bProbe?.passCount !== undefined &&
      aProbe.sampleCount &&
      bProbe.sampleCount
    ) {
      const ratio =
        aProbe.passCount > 0
          ? bProbe.passCount / aProbe.passCount
          : bProbe.passCount > 0
            ? Infinity
            : 1;
      metrics.push({
        text: `${bProbe.passCount}/${bProbe.sampleCount} vs ${aProbe.passCount}/${aProbe.sampleCount}${Number.isFinite(ratio) && ratio !== 1 ? ` (${Number(ratio.toPrecision(2))}×)` : ""}`,
        tone:
          bProbe.passCount > aProbe.passCount
            ? "good"
            : bProbe.passCount < aProbe.passCount
              ? "warn"
              : "accent",
      });
    }

    const aRes = resolveSearchPanel(page, aPanel);
    const bRes = resolveSearchPanel(page, bPanel);
    if (aRes.problem && bRes.problem && aRes.problem.id !== bRes.problem.id) {
      const pills = branchDeltaPills(
        branchDeltas(page, aRes.problem, bRes.problem),
      );
      for (const p of pills.slice(0, 2)) {
        metrics.push({ text: p.label, tone: "accent" });
      }
    }
    if (!metrics.length) {
      metrics.push({
        text: `${aView.title} ↔ ${bView.title}`,
        tone: "accent",
      });
    }

    return {
      x1,
      y1,
      x2,
      y2,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
      horizontal: Math.abs(dx) >= Math.abs(dy),
      pinned: !(
        altHeld &&
        selectedId &&
        effectiveHover &&
        selectedId !== effectiveHover
      ),
      metrics,
    };
  }, [page, probes, selectedId, effectiveHover, pinnedPair, altHeld, peel]);

  return (
    <>
      {redline && (
        <div
          className="cs-redline-layer"
          aria-live="polite"
          data-canvas-redline=""
          data-pinned={redline.pinned || undefined}
        >
          <svg className="cs-redline-svg" aria-hidden="true">
            <line
              x1={redline.x1}
              y1={redline.y1}
              x2={redline.x2}
              y2={redline.y2}
              stroke="var(--canvas-accent)"
              strokeWidth="1.75"
              strokeDasharray="4 3"
            />
            {redline.horizontal ? (
              <>
                <line
                  x1={redline.x1}
                  y1={redline.y1 - 8}
                  x2={redline.x1}
                  y2={redline.y1 + 8}
                  stroke="var(--canvas-accent)"
                  strokeWidth="1.75"
                />
                <line
                  x1={redline.x2}
                  y1={redline.y2 - 8}
                  x2={redline.x2}
                  y2={redline.y2 + 8}
                  stroke="var(--canvas-accent)"
                  strokeWidth="1.75"
                />
              </>
            ) : (
              <>
                <line
                  x1={redline.x1 - 8}
                  y1={redline.y1}
                  x2={redline.x1 + 8}
                  y2={redline.y1}
                  stroke="var(--canvas-accent)"
                  strokeWidth="1.75"
                />
                <line
                  x1={redline.x2 - 8}
                  y1={redline.y2}
                  x2={redline.x2 + 8}
                  y2={redline.y2}
                  stroke="var(--canvas-accent)"
                  strokeWidth="1.75"
                />
              </>
            )}
          </svg>
          <div
            className="cs-redline-callout"
            style={{ left: redline.mx, top: redline.my }}
          >
            {redline.metrics.map((m, i) => (
              <span key={i} data-tone={m.tone}>
                {m.text}
              </span>
            ))}
          </div>
        </div>
      )}
      {peel && (
        <div className="cs-peel-layer" aria-hidden="true" data-branch-peel="">
          <svg className="cs-redline-svg">
            <path
              d={`M ${peel.origin.x + peel.origin.width / 2} ${peel.origin.y + peel.origin.height / 2} Q ${(peel.origin.x + peel.at.x + peel.origin.width) / 2} ${Math.min(peel.origin.y, peel.at.y) - 36}, ${peel.at.x + peel.origin.width / 2} ${peel.at.y + peel.origin.height / 2}`}
              fill="none"
              stroke="var(--canvas-accent)"
              strokeWidth="2"
              strokeDasharray="6 4"
            />
          </svg>
          <div
            className="cs-peel-ghost"
            style={{
              left: peel.at.x,
              top: peel.at.y,
              width: peel.origin.width,
              height: peel.origin.height,
            }}
          >
            <div className="cs-peel-badge">
              Branch · {peel.title} — Drop to place
            </div>
          </div>
        </div>
      )}
      {closure &&
        (() => {
          const pos = positions(page);
          const from = pos[closure.targetId];
          const to = pos[closure.inputId];
          if (!from || !to) return null;
          const x1 = from.x + 110;
          const y1 = from.y + 20;
          const x2 = to.x + 110;
          const y2 = to.y + 20;
          const cx = Math.max(x1, x2) + 96;
          const cy = (y1 + y2) / 2;
          return (
            <div
              className="cs-closure-layer"
              role="status"
              aria-label="Live sizing closure"
              data-sizing-closure=""
            >
              <svg className="cs-redline-svg" aria-hidden="true">
                <path
                  className="cs-closure-arc"
                  d={`M ${x1} ${y1} Q ${cx} ${cy}, ${x2} ${y2}`}
                />
                <circle cx={x1} cy={y1} r="4" fill="var(--canvas-accent)" />
                <circle cx={x2} cy={y2} r="4" fill="var(--canvas-success)" />
              </svg>
              <div
                className="cs-closure-card"
                style={{ left: (cx + (x1 + x2) / 2) / 2, top: cy }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <strong>
                  ⟲ {closure.inputName} ⟲ {closure.targetName}
                </strong>
                <span data-converged={closure.converged || undefined}>
                  {fmt(closure.initial)} → <b>{closure.formatted}</b> ·{" "}
                  {closure.converged
                    ? `Converged (${closure.iterations.length} iters)`
                    : `Residual ${fmt(closure.residual)} ${closure.unit}`}
                </span>
                <div className="cs-closure-actions">
                  {onApplyClosure && (
                    <button
                      type="button"
                      className="cs-closure-apply"
                      aria-label="Apply sizing closure"
                      onClick={onApplyClosure}
                    >
                      Apply {closure.formatted}
                    </button>
                  )}
                  {onPinClosure && (
                    <button
                      type="button"
                      className="cs-closure-pin"
                      aria-label="Pin live sizing closure loop"
                      title="Keep this closed-loop solver active across all Search Maps, Tornado, Pareto, and Swaps"
                      onClick={onPinClosure}
                    >
                      ⟲ Pin loop
                    </button>
                  )}
                  {onDismissClosure && (
                    <button
                      type="button"
                      aria-label="Dismiss sizing closure"
                      onClick={onDismissClosure}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      {!!page.closures?.length &&
        (() => {
          const pos = positions(page);
          const proj = project(page);
          const ownerOf = new Map<string, string>();
          for (const m of page.models ?? []) {
            if (m.presentation?.folded && pos[m.id]) {
              for (const mid of m.members) ownerOf.set(mid, m.id);
            }
          }
          const anchor = (id: string) => {
            const owner = ownerOf.get(id);
            return owner && pos[owner]
              ? { p: pos[owner], isModel: true }
              : pos[id]
                ? { p: pos[id], isModel: false }
                : undefined;
          };
          return page.closures.map((loop) => {
            if (
              closure &&
              closure.inputId === loop.inputId &&
              closure.targetId === loop.targetId
            )
              return null;
            const from = anchor(loop.targetId);
            const to = anchor(loop.inputId);
            if (!from || !to) return null;
            const inName =
              proj.statements.get(loop.inputId)?.name ?? loop.inputId;
            const outName =
              proj.statements.get(loop.targetId)?.name ?? loop.targetId;
            const active = loop.enabled !== false;
            const x1 = from.p.x + (from.isModel ? 8 : 18);
            const y1 = from.p.y + (from.isModel ? 64 : 20);
            const x2 = to.p.x + (to.isModel ? 8 : 244);
            const y2 = to.p.y + (to.isModel ? 64 : 24);
            const cx = (x1 + x2) / 2;
            const cy = Math.min(y1, y2) - 42;
            return (
              <div
                key={loop.id}
                className="cs-closure-layer cs-closure-pinned"
                data-active={active || undefined}
                data-pinned-closure={loop.id}
              >
                <svg className="cs-redline-svg" aria-hidden="true">
                  <path
                    className="cs-closure-arc"
                    d={`M ${x1} ${y1} Q ${cx} ${cy}, ${x2} ${y2}`}
                    opacity={active ? 0.85 : 0.28}
                  />
                  <circle
                    cx={x1}
                    cy={y1}
                    r="4"
                    fill={
                      active ? "var(--canvas-accent)" : "var(--canvas-muted)"
                    }
                  />
                  <circle
                    cx={x2}
                    cy={y2}
                    r="4"
                    fill={
                      active ? "var(--canvas-success)" : "var(--canvas-muted)"
                    }
                  />
                </svg>
                <div
                  className="cs-closure-pill"
                  style={{ left: cx, top: cy + 12 }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="cs-closure-pill-toggle"
                    aria-label={
                      active
                        ? `Pause closure loop ${outName} to ${inName}`
                        : `Resume closure loop ${outName} to ${inName}`
                    }
                    title={
                      active
                        ? "Active closed-loop solver inside all Search Maps (click to pause)"
                        : "Paused closure loop (click to resume)"
                    }
                    onClick={() => onToggleClosure?.(loop.id)}
                  >
                    ⟲ {loop.name || `${outName} ↔ ${inName}`}
                  </button>
                  {onRemoveClosure && (
                    <button
                      type="button"
                      className="cs-closure-pill-del"
                      aria-label={`Remove closure loop ${outName} to ${inName}`}
                      onClick={() => onRemoveClosure(loop.id)}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          });
        })()}
      {socketWire && (
        <div className="cs-closure-layer" aria-hidden="true">
          <svg className="cs-redline-svg">
            <path
              className="cs-socket-wire"
              d={`M ${socketWire.x1} ${socketWire.y1} C ${socketWire.x1 + 56} ${socketWire.y1}, ${socketWire.x2 - 56} ${socketWire.y2}, ${socketWire.x2} ${socketWire.y2}`}
            />
            <circle
              cx={socketWire.x2}
              cy={socketWire.y2}
              r="4.5"
              fill="var(--canvas-accent)"
            />
          </svg>
        </div>
      )}
    </>
  );
}
