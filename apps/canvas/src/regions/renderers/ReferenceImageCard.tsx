import { useState, type PointerEvent } from "react";
import {
  AlertTriangle,
  Eraser,
  Eye,
  GripVertical,
  Lock,
  PenTool,
  RefreshCw,
  Trash2,
  Unlock,
} from "lucide-react";
import type * as f from "@manifold/foundation";
import type { CanvasTransform } from "../canvasTransforms";
import { TransformMenu } from "./TransformMenu";
import { useLayoutGesture } from "../interaction/useLayoutGesture";
import {
  MAX_REFERENCE_IMAGE_DIM,
  MAX_REFERENCE_IMAGE_NAME,
  MIN_REFERENCE_IMAGE_DIM,
  REFERENCE_IMAGE_LENSES,
  referenceImageDataUrl,
  type AttachedStroke,
  type ReferenceImage,
  type ReferenceImageEntry,
  type ReferenceImageLens,
} from "../referenceImages";
import type { Point } from "../document";
import "../styles/referenceImages.css";

function strokePath(points: readonly { u: number; v: number }[]) {
  if (!points.length) return "";
  return points
    .map(
      (pt, i) =>
        `${i === 0 ? "M" : "L"} ${(pt.u * 100).toFixed(2)} ${(pt.v * 100).toFixed(2)}`,
    )
    .join(" ");
}

export type DerivedTargetReadout = Readonly<{
  id: string;
  text: string;
  formatted?: string;
  pass?: boolean;
}>;

export function ReferenceImageCard({
  document,
  entry,
  selected,
  markupCount,
  staleDerivationCount,
  derivedReadouts,
  transforms,
  zoom,
  cancelVersion,
  onSelect,
  onUpdate,
  onAddStroke,
  onClearStrokes,
  onDelete,
  onTransform,
  onRetransformStale,
}: {
  document: f.Document;
  entry: ReferenceImageEntry;
  selected: boolean;
  markupCount: number;
  staleDerivationCount: number;
  derivedReadouts?: readonly DerivedTargetReadout[];
  transforms: readonly CanvasTransform[];
  zoom: number;
  cancelVersion: unknown;
  onSelect: () => void;
  onUpdate: (patch: {
    image?: Partial<Omit<ReferenceImage, "document" | "assetId">>;
    at?: Point;
  }) => void;
  onAddStroke: (stroke: AttachedStroke) => void;
  onClearStrokes: () => void;
  onDelete: () => void;
  onTransform: (transform: CanvasTransform) => void;
  onRetransformStale: () => void;
}) {
  const { image, view } = entry;
  const locked = !!image.locked;
  const activeLens: ReferenceImageLens =
    derivedReadouts?.length && image.lens ? image.lens : "source";
  const opacity =
    activeLens === "overlay"
      ? Math.min(image.opacity ?? 1, 0.5)
      : (image.opacity ?? 1);
  const strokes = image.strokes ?? [];
  const totalMarkup = strokes.length + markupCount;
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(image.name);
  const [marking, setMarking] = useState(false);
  const [draftStroke, setDraftStroke] = useState<AttachedStroke | null>(null);

  const layout = useLayoutGesture({
    geometry: {
      at: { x: view.x, y: view.y },
      width: image.width,
      height: image.height,
    },
    zoom,
    cancelVersion,
    minWidth: MIN_REFERENCE_IMAGE_DIM,
    maxWidth: MAX_REFERENCE_IMAGE_DIM,
    minHeight: MIN_REFERENCE_IMAGE_DIM,
    maxHeight: MAX_REFERENCE_IMAGE_DIM,
    cancel: () => {},
    complete: (next) => {
      const moved = next.at.x !== view.x || next.at.y !== view.y;
      const resized =
        next.width !== image.width || next.height !== image.height;
      if (!moved && !resized) return;
      onUpdate({
        ...(moved ? { at: next.at } : {}),
        ...(resized
          ? { image: { width: next.width, height: next.height } }
          : {}),
      });
    },
  });

  const commitName = () => {
    setEditingName(false);
    const trimmed = draftName.trim().slice(0, MAX_REFERENCE_IMAGE_NAME);
    if (trimmed && trimmed !== image.name) {
      onUpdate({ image: { name: trimmed } });
    } else {
      setDraftName(image.name);
    }
  };

  const localPoint = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      u: Math.max(-0.2, Math.min(1.2, (e.clientX - rect.left) / rect.width)),
      v: Math.max(-0.2, Math.min(1.2, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onInkDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!marking || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = localPoint(e);
    setDraftStroke({
      id: `s-${crypto.randomUUID().slice(0, 8)}`,
      color: "#f59e0b",
      width: 2.5,
      points: [pt],
    });
  };

  const onInkMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!draftStroke) return;
    e.stopPropagation();
    const pt = localPoint(e);
    setDraftStroke((prev) =>
      prev ? { ...prev, points: [...prev.points, pt] } : null,
    );
  };

  const onInkUp = (e: PointerEvent<SVGSVGElement>) => {
    if (!draftStroke) return;
    e.stopPropagation();
    const finished = draftStroke;
    setDraftStroke(null);
    if (finished.points.length >= 1) onAddStroke(finished);
  };

  const dataUrl = referenceImageDataUrl(document, image);

  return (
    <figure
      className={`ref-img-card${selected ? " is-selected" : ""}${locked ? " is-locked" : ""}${marking ? " is-marking" : ""}${staleDerivationCount > 0 ? " is-stale" : ""}`}
      data-media-id={entry.id}
      aria-label={`Reference image: ${image.name}`}
      style={{
        left: layout.value.at.x,
        top: layout.value.at.y,
        width: layout.value.width,
        height: layout.value.height,
        margin: 0,
      }}
      onPointerDown={(e) => {
        if (locked && !marking) return;
        e.stopPropagation();
        onSelect();
      }}
      onPointerMove={layout.move}
      onPointerUp={layout.finish}
      onPointerCancel={layout.cancel}
      onLostPointerCapture={layout.cancel}
    >
      <figcaption
        className="ref-img-head er-object-actions"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {!locked && (
          <button
            type="button"
            className="ref-img-grip"
            aria-label="Move reference image"
            title="Drag to move (attached markup moves with the image)"
            onPointerDown={(e) => {
              onSelect();
              layout.start(e, false);
            }}
          >
            <GripVertical size={14} />
          </button>
        )}
        {!locked && editingName ? (
          <input
            className="ref-img-title-input"
            aria-label="Reference image name"
            autoFocus
            maxLength={MAX_REFERENCE_IMAGE_NAME}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitName();
              if (e.key === "Escape") {
                setDraftName(image.name);
                setEditingName(false);
              }
            }}
          />
        ) : (
          <span
            className="ref-img-title"
            title={image.note ? `${image.name} — ${image.note}` : image.name}
            onDoubleClick={() => {
              if (locked) return;
              setDraftName(image.name);
              setEditingName(true);
            }}
          >
            {image.name}
          </span>
        )}
        <div className="ref-img-actions">
          {derivedReadouts && derivedReadouts.length > 0 && (
            <div
              className="ref-img-lenses"
              role="tablist"
              aria-label="Reference image lens"
            >
              {REFERENCE_IMAGE_LENSES.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={activeLens === kind}
                  className={activeLens === kind ? "is-active" : undefined}
                  onClick={() => onUpdate({ image: { lens: kind } })}
                >
                  {kind}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            aria-label="Mark up reference image"
            aria-pressed={marking}
            title={
              marking
                ? "Drawing attached markup (moves & scales with image) — click to finish"
                : "Sketch attached markup directly on this image"
            }
            onClick={() => setMarking((v) => !v)}
          >
            <PenTool size={13} />
            <span>{marking ? "Done" : "Mark up"}</span>
          </button>
          {strokes.length > 0 && (
            <button
              type="button"
              aria-label="Clear attached markup"
              title="Clear attached ink strokes (Undo restores)"
              onClick={onClearStrokes}
            >
              <Eraser size={13} />
            </button>
          )}
          <TransformMenu
            transforms={transforms}
            label="Transform"
            title="Ask the assistant to read this image and markup and transform it into equations, 2D geometry, a curve, or a model"
            onSelect={onTransform}
          />
          <button
            type="button"
            aria-label={
              opacity < 0.9 ? "Restore full opacity" : "Dim image for tracing"
            }
            aria-pressed={opacity < 0.9}
            title={
              opacity < 0.9
                ? "Opacity 55% (tracing) — click for 100%"
                : "Dim to 55% for tracing"
            }
            onClick={() =>
              onUpdate({ image: { opacity: opacity < 0.9 ? 1 : 0.55 } })
            }
          >
            <Eye size={13} />
          </button>
          <button
            type="button"
            aria-label={
              locked ? "Unlock reference image" : "Lock reference image"
            }
            aria-pressed={locked}
            title={
              locked
                ? "Unlock to move or resize"
                : "Lock in place so canvas gestures pass through"
            }
            onClick={() => onUpdate({ image: { locked: !locked } })}
          >
            {locked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
          {!locked && (
            <button
              type="button"
              aria-label="Delete reference image"
              title="Remove reference image"
              onClick={onDelete}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </figcaption>
      <div className="ref-img-body">
        {dataUrl && activeLens !== "derived" && (
          <img
            src={dataUrl}
            alt={image.name}
            draggable={false}
            style={{ opacity }}
          />
        )}
        {derivedReadouts &&
          derivedReadouts.length > 0 &&
          (activeLens === "overlay" || activeLens === "derived") && (
            <div
              className={`ref-img-derived-layer${activeLens === "overlay" ? " is-overlay" : ""}`}
            >
              {derivedReadouts.map((item) => (
                <div key={item.id} className="ref-img-derived-row">
                  <span className="ref-img-derived-text">{item.text}</span>
                  {item.pass !== undefined ? (
                    <span
                      className={`ref-img-derived-val ${item.pass ? "is-pass" : "is-fail"}`}
                    >
                      {item.pass ? "PASS" : "FAIL"}
                    </span>
                  ) : item.formatted ? (
                    <span className="ref-img-derived-val">
                      = {item.formatted}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        {(strokes.length > 0 || draftStroke || marking) && (
          <svg
            className={`ref-img-markup-svg${marking ? " is-drawing" : ""}`}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            onPointerDown={onInkDown}
            onPointerMove={onInkMove}
            onPointerUp={onInkUp}
            onPointerCancel={onInkUp}
          >
            {[...strokes, ...(draftStroke ? [draftStroke] : [])].map((s) => (
              <path
                key={s.id}
                d={strokePath(s.points)}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width * 0.35}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        )}
        {totalMarkup > 0 && (
          <span className="ref-img-markup-badge er-object-actions">
            {totalMarkup} markup{totalMarkup === 1 ? "" : "s"}
          </span>
        )}
        {staleDerivationCount > 0 && (
          <button
            type="button"
            className="ref-img-stale-pill er-object-actions"
            title="Upstream image or markup changed since derivation — click to re-transform"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onRetransformStale}
          >
            <AlertTriangle size={11} />
            <span>
              {staleDerivationCount} derived target
              {staleDerivationCount === 1 ? "" : "s"} stale
            </span>
            <RefreshCw size={11} />
            <span>Re-transform</span>
          </button>
        )}
      </div>
      {!locked && !marking && (
        <div
          className="ref-img-resize er-resize-handle"
          role="separator"
          aria-label="Resize reference image"
          title="Drag to resize (attached markup scales with the image)"
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelect();
            layout.start(e, true);
          }}
        />
      )}
    </figure>
  );
}
