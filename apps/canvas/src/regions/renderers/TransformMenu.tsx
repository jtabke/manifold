import { useRef } from "react";
import { Sparkles } from "lucide-react";
import type { CanvasTransform } from "../canvasTransforms";

/** Compact disclosure menu exposing context-aware agent transformations for any selection. */
export function TransformMenu({
  transforms,
  label = "Transform",
  disabled = false,
  hidden = false,
  title = "Ask the agent to read and transform this selection into another live representation",
  onSelect,
}: {
  transforms: readonly CanvasTransform[];
  label?: string;
  disabled?: boolean;
  hidden?: boolean;
  title?: string;
  onSelect: (transform: CanvasTransform) => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  if (hidden) return null;
  return (
    <details
      ref={detailsRef}
      className="er-selection-more er-transform-menu"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <summary
        aria-label={label}
        title={title}
        className="er-transform-trigger"
        aria-disabled={disabled || undefined}
        onClick={(e) => {
          if (disabled) e.preventDefault();
        }}
      >
        <Sparkles size={13} />
        <span>{label}</span>
      </summary>
      <div className="er-selection-more-actions er-transform-list" role="menu">
        {transforms.map((transform) => (
          <button
            key={transform.id}
            type="button"
            role="menuitem"
            title={transform.description}
            onClick={() => {
              if (detailsRef.current) detailsRef.current.open = false;
              onSelect(transform);
            }}
          >
            <span className="er-transform-item-label">{transform.label}</span>
            <small className="er-transform-item-desc">
              {transform.description}
            </small>
          </button>
        ))}
      </div>
    </details>
  );
}
