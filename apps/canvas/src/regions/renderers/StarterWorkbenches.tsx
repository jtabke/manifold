import { Compass, Layers, Rocket, Sparkles, Zap } from "lucide-react";
import {
  STARTER_WORKBENCHES,
  type StarterWorkbenchId,
} from "../starterWorkbenches";

type Props = {
  onSelect: (id: StarterWorkbenchId) => void;
  onOpenPalette: () => void;
};

/** Non-blocking bottom-center Starter Workbench Strip shown only on an empty
 * canvas so engineers can launch a complete multi-physics workspace in 1 click
 * or click anywhere on the canvas to start writing equations. */
export function StarterWorkbenches({ onSelect, onOpenPalette }: Props) {
  const iconFor = (id: StarterWorkbenchId) =>
    id === "evtol-trade" ? (
      <Compass size={15} />
    ) : id === "power-inverter" ? (
      <Zap size={15} />
    ) : id === "rocket-stages" ? (
      <Rocket size={15} />
    ) : (
      <Layers size={15} />
    );

  return (
    <aside
      className="sw-gallery"
      role="region"
      aria-label="Starter engineering workbenches"
      data-starter-gallery=""
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sw-head">
        <span>
          <Sparkles size={13} /> Start a live engineering workbench
        </span>
        <button
          type="button"
          className="sw-palette-btn"
          onClick={onOpenPalette}
        >
          <kbd>Shift+A</kbd> Quick Add
        </button>
      </div>
      <div className="sw-cards">
        {STARTER_WORKBENCHES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="sw-card"
            onClick={() => onSelect(item.id)}
          >
            <div className="sw-card-top">
              {iconFor(item.id)}
              <strong>{item.title}</strong>
              <span className="sw-badge">{item.badge}</span>
            </div>
            <small>{item.subtitle}</small>
          </button>
        ))}
      </div>
    </aside>
  );
}
