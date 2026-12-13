import { useLayoutEffect, useRef, useState } from "react";
import {
  Box,
  Clock3,
  Layers3,
  Fan,
  Battery,
  Scale,
  Workflow,
  X,
  MoreHorizontal,
} from "lucide-react";
import {
  MODEL_ICONS,
  MODEL_SHAPES,
  MODEL_EXTERIORS,
  type NestedModel,
  type ModelAppearancePatch,
} from "../models";
import type { Page } from "../document";
import {
  exteriorLabels,
  exteriorSources,
  exteriorNeedsSource,
} from "../modelExteriorView";

import { quantityTitle } from "../systemExploration";
const modelIcons = {
  box: Box,
  clock: Clock3,
  layers: Layers3,
  fan: Fan,
  battery: Battery,
  scale: Scale,
  workflow: Workflow,
};
const shapeLabels = {
  plain: "Plain",
  pill: "Pill",
  stack: "Stack",
  frame: "Frame",
  slant: "Angled",
  double: "Double edge",
  band: "Banded",
};
export type AppearanceChange = (
  id: string,
  patch: ModelAppearancePatch,
) => void;
export function ModelGlyph({ model }: { model: NestedModel }) {
  const Icon = modelIcons[model.presentation?.icon || "box"] || Box;
  return (
    <Icon
      className="model-glyph"
      aria-hidden="true"
      data-model-icon={model.presentation?.icon || "box"}
      size={25}
      strokeWidth={1.5}
    />
  );
}

/** Every model uses the same optional appearance controls; no domain classification. */
export function ModelAppearance({
  model,
  change,
  page,
}: {
  model: NestedModel;
  change: AppearanceChange;
  page: Page;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLSpanElement>(null);
  const view = model.presentation?.exterior;
  const sources =
    view && open && exteriorNeedsSource(view.kind)
      ? exteriorSources(page, model, view.kind)
      : [];
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  // Render at screen scale so the controls remain legible at distant zoom.
  useLayoutEffect(() => {
    const node = menu.current,
      button = trigger.current;
    if (!open || !node || !button) return;
    const place = () => {
      const b = button.getBoundingClientRect();
      const x =
        b.right + 10 + node.offsetWidth < innerWidth - 10
          ? b.right + 10
          : b.left - node.offsetWidth - 10;
      node.style.left =
        Math.max(10, Math.min(x, innerWidth - node.offsetWidth - 10)) + "px";
      node.style.top =
        Math.max(10, Math.min(b.top, innerHeight - node.offsetHeight - 10)) +
        "px";
    };
    node.showPopover();
    place();
    node.querySelector("select")?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(node);
    const outside = (e: globalThis.PointerEvent) => {
      if (
        !node.contains(e.target as Node) &&
        !button.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      resize.disconnect();
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [open]);
  const port = (
    ids: string[],
    field: "primaryOutput" | "exploreInput",
    label: string,
  ) =>
    (ids.length > 1 || !!model.presentation?.[field]) && (
      <label>
        {label}
        <select
          aria-label={label}
          value={model.presentation?.[field] ?? ""}
          onChange={(e) =>
            change(model.id, { [field]: e.target.value || null })
          }
        >
          <option value="">Automatic</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {page.regions.find((r) => r.id === id)?.data?.name ||
                quantityTitle(id, page)}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <span
      className="model-appearance"
      data-canvas-controls=""
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        className="model-appearance-trigger"
        aria-label={`Model options ${model.name}`}
        title="Model exterior and appearance"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <span
          ref={menu}
          popover="manual"
          role="dialog"
          aria-label={`Model appearance ${model.name}`}
          className="model-appearance-options"
        >
          <strong>Model appearance</strong>
          <button
            className="model-appearance-close"
            aria-label="Close model appearance"
            onClick={close}
          >
            <X size={14} />
          </button>
          <label>
            Exterior
            <select
              aria-label="Model exterior"
              value={view?.kind || "interface"}
              onChange={(e) => {
                const kind = e.target.value as (typeof MODEL_EXTERIORS)[number];
                change(model.id, {
                  exterior: {
                    kind,
                    source: exteriorSources(page, model, kind)[0]?.id,
                  },
                });
              }}
            >
              {MODEL_EXTERIORS.map((kind) => (
                <option key={kind} value={kind}>
                  {exteriorLabels[kind]}
                </option>
              ))}
            </select>
          </label>
          {view &&
            exteriorNeedsSource(view.kind) &&
            (sources.length ? (
              <label>
                Source
                <select
                  aria-label="Model exterior source"
                  value={view.source || ""}
                  onChange={(e) =>
                    change(model.id, {
                      exterior: {
                        kind: view.kind,
                        source: e.target.value || undefined,
                      },
                    })
                  }
                >
                  <option value="">Choose source…</option>
                  {view.source &&
                    !sources.some((s) => s.id === view.source) && (
                      <option value={view.source}>Unavailable source</option>
                    )}
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <small>
                {view.kind === "response"
                  ? "Create a live plot from a calculation in this model to use this view."
                  : "No source available for this view."}
              </small>
            ))}
          {port(model.outputs, "primaryOutput", "Main result")}
          {port(model.inputs, "exploreInput", "Lead input")}
          <label>
            Icon
            <select
              aria-label="Model icon"
              value={model.presentation?.icon || "box"}
              onChange={(e) =>
                change(model.id, {
                  icon: e.target.value as (typeof MODEL_ICONS)[number],
                })
              }
            >
              {MODEL_ICONS.map((icon) => (
                <option key={icon} value={icon}>
                  {icon[0].toUpperCase() + icon.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Shape
            <select
              aria-label="Model shape"
              value={model.presentation?.shape || "plain"}
              onChange={(e) =>
                change(model.id, {
                  shape: e.target.value as (typeof MODEL_SHAPES)[number],
                })
              }
            >
              {MODEL_SHAPES.map((shape) => (
                <option key={shape} value={shape}>
                  {shapeLabels[shape]}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={() =>
              change(model.id, {
                icon: "box",
                shape: "plain",
                primaryOutput: null,
                exploreInput: null,
                exterior: { kind: "interface" },
              })
            }
          >
            Reset appearance
          </button>
        </span>
      )}
    </span>
  );
}
