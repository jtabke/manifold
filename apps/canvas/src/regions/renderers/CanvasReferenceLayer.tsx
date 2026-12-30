import {
  useState,
  type Dispatch,
  type PointerEvent,
  type SetStateAction,
} from "react";
import { Eraser, Pin, Sparkles, X } from "lucide-react";
import type * as f from "@manifold/foundation";
import { display, evaluate, passes, same } from "../../notebook/math";
import type { Page, Point, RegionSession } from "../document";
import type { CanvasFrame } from "../selection";
import type { Projection } from "../worksheetProjection";
import { resolveCanvasTransforms } from "../canvasTransforms";
import {
  addReferenceImageStroke,
  clearReferenceImageStrokes,
  deleteReferenceImages,
  editReferenceImage,
  referenceImages,
  type AttachedStroke,
} from "../referenceImages";
import {
  addObjectStroke,
  clearObjectStrokes,
  objectMarkups,
} from "../objectMarkup";
import { derivations, staleSourcesForDerivation } from "../derivations";
import { drawings } from "../drawing";
import { drawingGeometry } from "../drawingGeometry";
import { systemBlocks } from "../systemBlocks";
import {
  deleteIntentPin,
  readIntentPins,
  upsertIntentPin,
  type IntentPin,
} from "../intentPins";
import {
  ReferenceImageCard,
  type DerivedTargetReadout,
} from "./ReferenceImageCard";

function strokePath(points: readonly { u: number; v: number }[]) {
  if (!points.length) return "";
  return points
    .map(
      (pt, i) =>
        `${i === 0 ? "M" : "L"} ${(pt.u * 100).toFixed(2)} ${(pt.v * 100).toFixed(2)}`,
    )
    .join(" ");
}

/** Self-contained layer for markable reference images, universal object markup, SVG derivation lineage wires, and resumable Intent Pins. */
export function CanvasReferenceLayer({
  document,
  page,
  projection,
  places,
  frames,
  session,
  selected,
  markupTargetId,
  setMarkupTargetId,
  zoom,
  setSelected,
  setCanvasSelection,
  setMessage,
  openAssistant,
}: {
  document: f.Document;
  page: Page;
  projection: Projection;
  places: Record<string, Point>;
  frames: readonly CanvasFrame[];
  session: RegionSession;
  selected: string | undefined;
  markupTargetId: string | undefined;
  setMarkupTargetId: Dispatch<SetStateAction<string | undefined>>;
  zoom: number;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  setMessage: (text: string) => void;
  openAssistant: (
    at: Point,
    focus?: string[],
    question?: string,
    submit?: boolean,
    sessionKey?: string,
  ) => boolean;
}) {
  const docId = document.document;
  const [pins, setPins] = useState<IntentPin[]>(() => readIntentPins(docId));
  const [draftObjectStroke, setDraftObjectStroke] =
    useState<AttachedStroke | null>(null);
  const entries = referenceImages(document);
  const allDerivations = derivations(document);
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const blockById = new Map(
    systemBlocks(document).map((entry) => [entry.id, entry]),
  );
  const drawingEntries = drawings(document);
  const drawingGeom = drawingEntries.length
    ? drawingGeometry(drawingEntries)
    : undefined;
  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  const markups = objectMarkups(document);
  const markupIds = new Set<string>([
    ...markups.keys(),
    ...(markupTargetId ? [markupTargetId] : []),
  ]);

  const centerOf = (id: string): Point | undefined => {
    const img = entryById.get(id);
    if (img) {
      return {
        x: img.view.x + img.image.width,
        y: img.view.y + img.image.height / 2,
      };
    }
    const blk = blockById.get(id);
    if (blk) {
      return {
        x: blk.view.x,
        y: blk.view.y + blk.block.height / 2,
      };
    }
    const drw = drawingGeom?.byId.get(id);
    if (drw && drawingGeom) {
      const box = drawingGeom.bounds(drw);
      return { x: box.x + box.width, y: box.y + box.height / 2 };
    }
    const at = places[id];
    if (at) return { x: at.x, y: at.y + 20 };
    return undefined;
  };

  const readoutsFor = (
    targetIds: readonly string[],
  ): DerivedTargetReadout[] => {
    const regionMap = new Map(page.regions.map((r) => [r.id, r]));
    const list: DerivedTargetReadout[] = [];
    for (const id of targetIds) {
      const region = regionMap.get(id);
      if (!region) continue;
      const stmt = projection.statements.get(id);
      const val = stmt ? projection.solved.values.get(stmt.name) : undefined;
      let pass: boolean | undefined;
      if (stmt && stmt.relation !== "=" && val && !projection.errors.has(id)) {
        try {
          const limit = evaluate(
            stmt.expression,
            (name) => {
              const found = projection.solved.values.get(name);
              if (!found) throw Error(`Unknown symbol ${name}`);
              return found;
            },
            3,
          );
          if (same(val.dimension, limit.dimension)) {
            pass = passes(stmt.relation, val.value, limit.value);
          }
        } catch {
          pass = undefined;
        }
      }
      list.push({
        id,
        text: region.text.split("\n")[0].slice(0, 64),
        ...(val ? { formatted: display(val) } : {}),
        ...(pass !== undefined ? { pass } : {}),
      });
    }
    return list;
  };

  const rememberPin = (
    label: string,
    intent: string,
    at: Point,
    focusIds: readonly string[],
    derivationId?: string,
  ): string => {
    const existing = pins.find(
      (p) =>
        (derivationId && p.derivationId === derivationId) ||
        p.focusIds[0] === focusIds[0],
    );
    const updated = upsertIntentPin(docId, {
      id: existing?.id,
      label,
      intent,
      at,
      focusIds,
      derivationId,
    });
    setPins(updated);
    return existing?.id ?? updated[0]?.id ?? docId;
  };

  return (
    <>
      {allDerivations.length > 0 && (
        <svg className="ref-lineage-svg" aria-hidden="true">
          {allDerivations.flatMap((drv) => {
            const staleSet = new Set(
              staleSourcesForDerivation(document, drv).map((s) => s.sourceId),
            );
            return drv.derivation.sources.flatMap((src) => {
              const p1 = centerOf(src.sourceId);
              if (!p1) return [];
              return drv.derivation.targets.map((targetId) => {
                const p2 = centerOf(targetId);
                if (!p2) return null;
                const cx = (p1.x + p2.x) / 2;
                const isStale = staleSet.has(src.sourceId);
                return (
                  <path
                    key={`${drv.id}:${src.sourceId}->${targetId}`}
                    className={`ref-lineage-edge${isStale ? " is-stale" : ""}`}
                    d={`M ${p1.x} ${p1.y} C ${cx} ${p1.y}, ${cx} ${p2.y}, ${p2.x} ${p2.y}`}
                  />
                );
              });
            });
          })}
        </svg>
      )}

      {entries.map((entry) => {
        const ctx = resolveCanvasTransforms(document, page, [entry.id]);
        const outgoing = allDerivations.filter((drv) =>
          drv.derivation.sources.some((s) => s.sourceId === entry.id),
        );
        const staleDerivations = outgoing.filter(
          (drv) => staleSourcesForDerivation(document, drv).length > 0,
        );
        const derivedTargets = [
          ...new Set(outgoing.flatMap((drv) => drv.derivation.targets)),
        ];
        const derivedReadouts = derivedTargets.length
          ? readoutsFor(derivedTargets)
          : undefined;
        return (
          <ReferenceImageCard
            key={entry.id}
            document={document}
            entry={entry}
            selected={selected === entry.id}
            markupCount={ctx.overlappingDrawings.length}
            staleDerivationCount={staleDerivations.length}
            derivedReadouts={derivedReadouts}
            transforms={ctx.suggestedTransforms}
            zoom={zoom}
            cancelVersion={document}
            onSelect={() => {
              setSelected(entry.id);
              setCanvasSelection([entry.id]);
            }}
            onUpdate={(patch) => {
              try {
                editReferenceImage(session, entry, patch);
              } catch (error) {
                setMessage((error as Error).message);
              }
            }}
            onAddStroke={(stroke) => {
              try {
                addReferenceImageStroke(session, entry, stroke);
              } catch (error) {
                setMessage((error as Error).message);
              }
            }}
            onClearStrokes={() => {
              try {
                clearReferenceImageStrokes(session, entry);
              } catch (error) {
                setMessage((error as Error).message);
              }
            }}
            onDelete={() => {
              try {
                deleteReferenceImages(session, [entry.id]);
                if (selected === entry.id) setSelected(undefined);
              } catch (error) {
                setMessage((error as Error).message);
              }
            }}
            onTransform={(transform) => {
              const anchor = {
                x: entry.view.x + entry.image.width + 20,
                y: entry.view.y,
              };
              const pinId = rememberPin(
                `${entry.image.name}: ${transform.label}`,
                transform.prompt || `Transform ${entry.image.name}`,
                anchor,
                ctx.focusIds,
              );
              openAssistant(
                anchor,
                [...ctx.focusIds],
                transform.prompt || undefined,
                transform.autoSubmit,
                `${docId}:${pinId}`.slice(0, 120),
              );
            }}
            onRetransformStale={() => {
              const targetIds = staleDerivations.flatMap(
                (d) => d.derivation.targets,
              );
              const derivationIds = staleDerivations.map((d) => d.id);
              const anchor = {
                x: entry.view.x + entry.image.width + 20,
                y: entry.view.y,
              };
              const prompt = `Upstream reference image "${entry.image.name}" or its markup changed since derivation(s) ${derivationIds.join(", ")} were recorded. Inspect the updated image and markup with look_at_canvas, update the derived targets via prepare_edit, and call recordDerivation with the existing derivation ID to refresh lineage.`;
              const focus = [...new Set([...ctx.focusIds, ...targetIds])];
              const pinId = rememberPin(
                `Sync ${entry.image.name}`,
                prompt,
                anchor,
                focus,
                derivationIds[0],
              );
              openAssistant(
                anchor,
                focus,
                prompt,
                true,
                `${docId}:${pinId}`.slice(0, 120),
              );
            }}
          />
        );
      })}

      {[...markupIds].map((targetId) => {
        if (entryById.has(targetId)) return null;
        const frame = frameById.get(targetId);
        const fallbackAt = places[targetId];
        const box = frame
          ? { x: frame.x, y: frame.y, width: frame.width, height: frame.height }
          : fallbackAt
            ? { x: fallbackAt.x, y: fallbackAt.y, width: 260, height: 80 }
            : null;
        if (!box) return null;
        const strokes = markups.get(targetId)?.strokes ?? [];
        const active = markupTargetId === targetId;
        const localPoint = (e: PointerEvent<SVGSVGElement>) => {
          const rect = e.currentTarget.getBoundingClientRect();
          return {
            u: Math.max(
              -0.2,
              Math.min(1.2, (e.clientX - rect.left) / rect.width),
            ),
            v: Math.max(
              -0.2,
              Math.min(1.2, (e.clientY - rect.top) / rect.height),
            ),
          };
        };
        return (
          <div
            key={`markup:${targetId}`}
            className={`obj-markup-overlay${active ? " is-active" : ""}`}
            data-markup-target={targetId}
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
            }}
          >
            <svg
              className={`ref-img-markup-svg${active ? " is-drawing" : ""}`}
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              onPointerDown={(e) => {
                if (!active || e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraftObjectStroke({
                  id: `os-${crypto.randomUUID().slice(0, 8)}`,
                  color: "#f59e0b",
                  width: 2.5,
                  points: [localPoint(e)],
                });
              }}
              onPointerMove={(e) => {
                if (!draftObjectStroke) return;
                e.stopPropagation();
                const pt = localPoint(e);
                setDraftObjectStroke((prev) =>
                  prev ? { ...prev, points: [...prev.points, pt] } : null,
                );
              }}
              onPointerUp={(e) => {
                if (!draftObjectStroke) return;
                e.stopPropagation();
                const finished = draftObjectStroke;
                setDraftObjectStroke(null);
                try {
                  addObjectStroke(session, targetId, finished);
                } catch (error) {
                  setMessage((error as Error).message);
                }
              }}
              onPointerCancel={() => setDraftObjectStroke(null)}
            >
              {[
                ...strokes,
                ...(active && draftObjectStroke ? [draftObjectStroke] : []),
              ].map((s) => (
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
            {active && (
              <div
                className="obj-markup-controls er-object-actions"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span>Marking up</span>
                {strokes.length > 0 && (
                  <button
                    type="button"
                    aria-label="Clear object markup"
                    onClick={() => clearObjectStrokes(session, targetId)}
                  >
                    <Eraser size={11} /> Clear
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Finish object markup"
                  onClick={() => setMarkupTargetId(undefined)}
                >
                  Done
                </button>
              </div>
            )}
          </div>
        );
      })}

      {pins.map((pin) => (
        <div
          key={pin.id}
          className="ref-intent-pin er-object-actions"
          data-intent-pin={pin.id}
          style={{ left: pin.at.x, top: Math.max(8, pin.at.y - 30) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="ref-intent-pin-open"
            title={`Resume spatial intent: ${pin.intent}`}
            onClick={() =>
              openAssistant(
                pin.at,
                [...pin.focusIds],
                `Resume pinned intent "${pin.label}": ${pin.intent}`,
                false,
                `${docId}:${pin.id}`.slice(0, 120),
              )
            }
          >
            <Pin size={11} />
            <Sparkles size={11} />
            <span>{pin.label}</span>
          </button>
          <button
            type="button"
            className="ref-intent-pin-close"
            aria-label="Remove intent pin"
            title="Dismiss intent pin"
            onClick={() => setPins(deleteIntentPin(docId, pin.id))}
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </>
  );
}
