/** Central CanvasObjectRegistry & orthogonal canvasPatch dispatcher over Manifold domain commands. */
import type { Point, RegionSession } from "./document.ts";
import {
  addReferenceImageStroke,
  clearReferenceImageStrokes,
  editReferenceImage,
  referenceImages,
  type AttachedStroke,
  type ReferenceImage,
  type ReferenceImageLens,
} from "./referenceImages.ts";
import {
  addObjectStroke,
  clearObjectStrokes,
  objectMarkups,
} from "./objectMarkup.ts";
import { derivations, refreshDerivation } from "./derivations.ts";

export type CanvasPatchRequest = {
  target: string;
  patch?: Record<string, unknown>;
  addStroke?: AttachedStroke;
  clearMarkup?: boolean;
};

/** Orthogonal patch verb: updates presentation/lens/lineage or attaches/clears local-space markup on any canvas object. */
export function applyCanvasPatch(
  session: RegionSession,
  request: CanvasPatchRequest,
) {
  const { target, patch, addStroke, clearMarkup } = request;
  if (!patch && !addStroke && !clearMarkup) {
    throw Error("canvasPatch requires patch, addStroke, or clearMarkup");
  }

  const refImage = referenceImages(session.document).find(
    (entry) => entry.id === target,
  );
  if (refImage) {
    session.atomic((staged) => {
      let current = referenceImages(staged.document).find(
        (entry) => entry.id === target,
      )!;
      if (patch && Object.keys(patch).length) {
        const imagePatch: Partial<
          Omit<ReferenceImage, "document" | "assetId">
        > = {};
        if (patch.name !== undefined) imagePatch.name = String(patch.name);
        if (patch.width !== undefined) imagePatch.width = Number(patch.width);
        if (patch.height !== undefined)
          imagePatch.height = Number(patch.height);
        if (patch.opacity !== undefined)
          imagePatch.opacity = Number(patch.opacity);
        if (patch.locked !== undefined)
          imagePatch.locked = Boolean(patch.locked);
        if (patch.note !== undefined) imagePatch.note = String(patch.note);
        if (patch.lens !== undefined)
          imagePatch.lens = patch.lens as ReferenceImageLens;
        const at =
          patch.at && typeof patch.at === "object"
            ? (patch.at as Point)
            : undefined;
        editReferenceImage(staged, current, {
          ...(Object.keys(imagePatch).length ? { image: imagePatch } : {}),
          ...(at ? { at } : {}),
        });
        current = referenceImages(staged.document).find(
          (entry) => entry.id === target,
        )!;
      }
      if (clearMarkup) {
        clearReferenceImageStrokes(staged, current);
        current = referenceImages(staged.document).find(
          (entry) => entry.id === target,
        )!;
      }
      if (addStroke) {
        addReferenceImageStroke(staged, current, addStroke);
      }
    });
    return { kind: "referenceImage" as const, id: target };
  }

  const drv = derivations(session.document).find(
    (entry) => entry.id === target,
  );
  if (drv) {
    if (addStroke || clearMarkup) {
      throw Error("Markup cannot be attached directly to a derivation edge");
    }
    refreshDerivation(session, drv, {
      ...(patch?.intent !== undefined ? { intent: String(patch.intent) } : {}),
      ...(patch?.summary !== undefined
        ? { summary: String(patch.summary) }
        : {}),
      ...(Array.isArray(patch?.sources)
        ? { sources: patch.sources.map(String) }
        : {}),
      ...(Array.isArray(patch?.targets)
        ? { targets: patch.targets.map(String) }
        : {}),
    });
    return { kind: "derivation" as const, id: target };
  }

  // Any other canvas object (region, plot, model, live view, etc.) supports universal attached markup!
  if (patch && Object.keys(patch).length) {
    throw Error(
      `Unsupported patch fields for "${target}"; use addStroke/clearMarkup for universal markup or a domain-specific edit.`,
    );
  }
  session.atomic((staged) => {
    if (clearMarkup) clearObjectStrokes(staged, target);
    if (addStroke) addObjectStroke(staged, target, addStroke);
  });
  return { kind: "markup" as const, id: target };
}

export function summarizeObjectMarkups(session: RegionSession) {
  return [...objectMarkups(session.document).values()].map((entry) => ({
    targetId: entry.targetId,
    strokeCount: entry.strokes.length,
    labels: entry.strokes.map((s) => s.label).filter((l): l is string => !!l),
  }));
}
