import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import type { DesignPoint } from "../designSpace";

// A pointer preview never changes study settings. Return to the initial
// coordinates, even after adaptive sampling has renumbered the grid.
export function useDesignPreview(
  points: DesignPoint[],
  point: DesignPoint,
  pick: (index: number) => void,
) {
  const [origin] = useState(point.inputs);
  const first = useMemo(() => {
    const inputs = Object.entries(origin);
    return points.find((p) =>
      inputs.every(([id, value]) => p.inputs[id] === value),
    );
  }, [points, origin]);
  const [hovered, peek] = useState<number>();
  const previewIndex =
    hovered === undefined || hovered === point.index
      ? undefined
      : points[hovered]?.index;
  const restore =
    first && first.index !== point.index
      ? () => {
          peek(undefined);
          pick(first.index);
        }
      : undefined;
  // Hover does not move keyboard focus. Intercept Escape even if focus is
  // still on the dialog's opener or toolbar. A drag clears peek on down.
  useEffect(() => {
    if (previewIndex === undefined) return;
    const dismiss = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      peek(undefined);
    };
    const clear = () => peek(undefined);
    document.addEventListener("keydown", dismiss, true);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("blur", clear);
    };
  }, [previewIndex !== undefined]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (
      e.key !== "Escape" ||
      !restore ||
      e.defaultPrevented ||
      !(
        e.target instanceof Element &&
        e.target.closest(".ds-grid, .ds-trade-plot, .ds-sliders, .ds-rank")
      )
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    restore();
  }
  return { previewIndex, peek, restore, onKeyDown };
}
