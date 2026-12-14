import { Hand, HelpCircle, ScanLine } from "lucide-react";
import { useSyncExternalStore } from "react";
import { CanvasCommandMenu } from "./CanvasCommandMenu";
import type { ZoomDisplay } from "../interaction/useCanvasNavigation";
export function CanvasNavigationControls({
  visible,
  hand,
  setHand,
  display,
  zoomBy,
  fitAll,
  fitSelection,
  resetZoom,
  shortcuts,
  fitShortcut,
  xray,
}: {
  visible: boolean;
  hand: boolean;
  setHand: (value: boolean) => void;
  display: ZoomDisplay;
  zoomBy: (direction: -1 | 1) => void;
  fitAll: () => void;
  fitSelection?: () => void;
  resetZoom: () => void;
  shortcuts: () => void;
  fitShortcut: string;
  xray?: {
    active: boolean;
    enabled: boolean;
    toggle: () => void;
    key: boolean;
  };
}) {
  const zoom = useSyncExternalStore(display.subscribe, display.read);
  const percent = `${zoom < 0.25 ? Number((zoom * 100).toFixed(1)) : Math.round(zoom * 100)}%`;
  return (
    <div
      className="er-zoom"
      role="group"
      aria-label="Canvas navigation"
      onPointerDown={(e) => {
        if ((e.target as Element).closest("button")) e.preventDefault();
      }}
      style={{
        display: visible ? undefined : "none",
      }}
    >
      {xray && (
        <button
          aria-label="X-ray"
          aria-pressed={xray.active}
          title={
            "X-ray · Inspect worksheet connections" +
            (xray.key ? " · Hold F8 for a quick look" : "")
          }
          disabled={!xray.enabled}
          onClick={xray.toggle}
        >
          <ScanLine size={16} />
        </button>
      )}
      <button
        aria-label="Pan canvas"
        aria-pressed={hand}
        title="Pan canvas · Space-drag or middle-button drag"
        onClick={() => setHand(!hand)}
      >
        <Hand size={15} />
      </button>
      <button
        aria-label="Zoom out"
        onClick={() => zoomBy(-1)}
        title="Zoom out (−)"
        disabled={zoom <= 0.1}
      >
        −
      </button>
      <CanvasCommandMenu
        label="Zoom"
        triggerText={percent}
        description={`Zoom: ${percent}`}
        align="right"
        preserveEditableFocus
      >
        <button type="button" onClick={resetZoom}>
          100%
        </button>
        <button type="button" onClick={fitSelection} disabled={!fitSelection}>
          Fit selection
        </button>
        <button
          type="button"
          title={`Fit all (double middle-click${fitShortcut === "Unassigned" ? "" : ` or ${fitShortcut}`})`}
          onClick={fitAll}
        >
          Fit all
        </button>
      </CanvasCommandMenu>
      <button
        aria-label="Zoom in"
        onClick={() => zoomBy(1)}
        title="Zoom in (+)"
        disabled={zoom >= 2}
      >
        +
      </button>
      <button
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts and canvas gestures"
        onClick={(event) => {
          // Zoom controls preserve editor focus on pointer-down. Help preserves that
          // draft too, but otherwise restores focus to its own invoker on dismissal.
          if (
            !document.activeElement?.closest(
              "input,textarea,select,[contenteditable=true]",
            )
          )
            event.currentTarget.focus({ preventScroll: true });
          shortcuts();
        }}
      >
        <HelpCircle size={14} />
      </button>
    </div>
  );
}
