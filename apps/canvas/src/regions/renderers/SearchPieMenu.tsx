import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type PieAction = {
  id: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  run: () => void;
};

type Props = {
  x: number;
  y: number;
  title: string;
  actions: PieAction[];
  releaseKey?: string;
  close: () => void;
};

const RADIUS = 88;
const DEADZONE = 24;

/** Blender-style directional radial pie menu for instant spatial commands.
 * Supports flick-and-release (Space), click, and number/arrow keys. */
export function SearchPieMenu({
  x,
  y,
  title,
  actions,
  releaseKey,
  close,
}: Props) {
  const [hovered, setHovered] = useState<number>(-1);
  const [beam, setBeam] = useState<{ x: number; y: number }>();
  const hoveredRef = useRef(-1);
  hoveredRef.current = hovered;

  // Keep menu comfortably inside viewport bounds.
  const cx = Math.max(138, Math.min(window.innerWidth - 138, x));
  const cy = Math.max(120, Math.min(window.innerHeight - 120, y));

  const choose = (index: number) => {
    const item = actions[index];
    close();
    if (item && !item.disabled) item.run();
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < DEADZONE) {
        setHovered(-1);
        setBeam(undefined);
        return;
      }
      // Angles start at North (-90 deg) and step clockwise.
      let angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      if (angle < 0) angle += 360;
      const step = 360 / actions.length;
      const idx = Math.floor(((angle + step / 2) % 360) / step);
      setHovered(idx);
      const clamp = Math.min(dist, RADIUS - 18);
      setBeam({ x: (dx / dist) * clamp, y: (dy / dist) * clamp });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === "Enter" && hoveredRef.current >= 0) {
        e.preventDefault();
        e.stopPropagation();
        choose(hoveredRef.current);
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= actions.length) {
        e.preventDefault();
        e.stopPropagation();
        choose(num - 1);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (releaseKey && e.code === releaseKey && hoveredRef.current >= 0) {
        e.preventDefault();
        e.stopPropagation();
        choose(hoveredRef.current);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [cx, cy, actions, releaseKey, close]);

  return createPortal(
    <div
      className="cs-pie-backdrop"
      role="menu"
      aria-label={`Radial actions for ${title}`}
      data-canvas-controls=""
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="cs-pie" style={{ left: cx, top: cy }}>
        <svg
          className="cs-pie-ring"
          viewBox="-120 -120 240 240"
          aria-hidden="true"
        >
          <circle cx="0" cy="0" r={RADIUS} className="cs-pie-orbit" />
          <circle cx="0" cy="0" r={DEADZONE} className="cs-pie-deadzone" />
          {beam && (
            <line
              x1="0"
              y1="0"
              x2={beam.x}
              y2={beam.y}
              className="cs-pie-beam"
            />
          )}
        </svg>
        <button
          type="button"
          className="cs-pie-center"
          aria-label="Cancel radial menu"
          onClick={close}
        >
          <span>Esc</span>
        </button>
        {actions.map((action, i) => {
          const deg = (i * 360) / actions.length - 90;
          const rad = (deg * Math.PI) / 180;
          const left = 120 + Math.cos(rad) * RADIUS;
          const top = 120 + Math.sin(rad) * RADIUS;
          return (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              className="cs-pie-item"
              data-hovered={hovered === i || undefined}
              data-active={action.active || undefined}
              style={{ left, top }}
              onPointerEnter={() => setHovered(i)}
              onClick={(e) => {
                e.stopPropagation();
                choose(i);
              }}
            >
              {action.icon}
              <span>{action.label}</span>
              <kbd>{i + 1}</kbd>
            </button>
          );
        })}
      </div>
    </div>,
    document.querySelector(".er-app") ?? document.body,
  );
}
