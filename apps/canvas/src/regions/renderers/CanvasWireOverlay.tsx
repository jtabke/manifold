import { useEffect, useState } from "react";
import type { Page, RegionSession } from "../document";
import { planConnection } from "../linking";

export type WireDragState = {
  sourceId: string;
  origin: { x: number; y: number };
  cursor: { x: number; y: number };
  hoverTarget?: string;
  compat?: "ok" | "bad";
  note?: string;
};

/** Interactive pointer-drag controller for Blender-style port-to-port wiring
 * between folded subsystem blocks with live unit-compatibility feedback. */
export function usePortWireDrag(
  working: Page,
  session: RegionSession,
  report: (msg: string) => void,
) {
  const [wireDrag, setWireDrag] = useState<WireDragState | null>(null);

  const wireCompatFor = (targetId: string): "ok" | "bad" | undefined => {
    if (!wireDrag || targetId === wireDrag.sourceId) return undefined;
    try {
      planConnection(working, wireDrag.sourceId, targetId);
      return "ok";
    } catch {
      return "bad";
    }
  };

  useEffect(() => {
    if (!wireDrag) return;
    const onMove = (e: globalThis.PointerEvent) => {
      const hit = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-wire-target]");
      const targetId = hit?.dataset.wireTarget;
      let compat: "ok" | "bad" | undefined;
      let note: string | undefined;
      if (targetId && targetId !== wireDrag.sourceId) {
        try {
          const plan = planConnection(working, wireDrag.sourceId, targetId);
          compat = "ok";
          note = plan.label;
        } catch (err) {
          compat = "bad";
          note = (err as Error).message;
        }
      }
      setWireDrag((cur) =>
        cur
          ? {
              ...cur,
              cursor: { x: e.clientX, y: e.clientY },
              hoverTarget: targetId,
              compat,
              note,
            }
          : null,
      );
    };
    const onUp = (e: globalThis.PointerEvent) => {
      const hit = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-wire-target]");
      const targetId = hit?.dataset.wireTarget;
      if (targetId && targetId !== wireDrag.sourceId) {
        try {
          const plan = planConnection(working, wireDrag.sourceId, targetId);
          const res = session.connect(plan);
          if (res.ok) report(`Wired: ${plan.label}`);
          else report(res.error || "Could not connect ports.");
        } catch (err) {
          report((err as Error).message);
        }
      }
      setWireDrag(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWireDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [wireDrag?.sourceId, working, session, report]);

  return {
    wireDrag,
    startWire: (sourceId: string, origin: { x: number; y: number }) =>
      setWireDrag({ sourceId, origin, cursor: origin }),
    wireCompatFor,
  };
}

export function CanvasWireOverlay({
  wireDrag,
}: {
  wireDrag: WireDragState | null;
}) {
  if (!wireDrag) return null;
  const { origin, cursor, compat } = wireDrag;
  const dx = Math.max(48, Math.abs(cursor.x - origin.x) * 0.45);
  const d = `M ${origin.x} ${origin.y} C ${origin.x + dx} ${origin.y}, ${cursor.x - dx} ${cursor.y}, ${cursor.x} ${cursor.y}`;
  const stroke =
    compat === "ok" ? "#34d399" : compat === "bad" ? "#fb7185" : "#38bdf8";
  return (
    <>
      <svg className="nm-wire-overlay" aria-hidden="true">
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth="6"
          opacity="0.18"
        />
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth="2.4"
          strokeDasharray={compat === "bad" ? "6 4" : undefined}
        />
        <circle cx={origin.x} cy={origin.y} r="4.5" fill={stroke} />
        <circle cx={cursor.x} cy={cursor.y} r="5" fill={stroke} />
      </svg>
      {wireDrag.note && (
        <div
          className="nm-wire-tooltip"
          data-compat={wireDrag.compat}
          style={{
            left: Math.min(window.innerWidth - 260, cursor.x + 14),
            top: Math.max(12, cursor.y - 28),
          }}
        >
          {compat === "ok" ? "✓ " : "✕ "}
          {wireDrag.note}
        </div>
      )}
    </>
  );
}
