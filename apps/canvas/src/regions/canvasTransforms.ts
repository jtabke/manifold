/** Context-aware "Transform anything" registry shared by UI menus and agent inspection. */
import type * as f from "@manifold/foundation";
import { project, type Page } from "./document.ts";
import { drawings } from "./drawing.ts";
import { drawingGeometry } from "./drawingGeometry.ts";
import {
  overlappingDrawingIds,
  overlappingReferenceImageIds,
  referenceImages,
} from "./referenceImages.ts";

export type TransformSourceKind =
  | "image"
  | "drawing"
  | "note"
  | "equation"
  | "dataset"
  | "model"
  | "plot";

export type CanvasTransform = Readonly<{
  id: string;
  label: string;
  description: string;
  prompt: string;
  autoSubmit: boolean;
}>;

export type TransformContext = Readonly<{
  focusIds: readonly string[];
  kinds: readonly TransformSourceKind[];
  overlappingDrawings: readonly string[];
  overlappingImages: readonly string[];
  suggestedTransforms: readonly CanvasTransform[];
}>;

const KEEP_SOURCE_RULE =
  "Keep the original source objects intact on the canvas, inspect visuals with look_at_canvas when images or drawings are included, record the source-to-target lineage with recordDerivation, and stage all edits through prepare_edit.";

export function resolveCanvasTransforms(
  document: f.Document,
  page: Page,
  selectionIds: readonly string[],
): TransformContext {
  const unique = [...new Set(selectionIds.filter(Boolean))];
  const images = referenceImages(document);
  const imageById = new Map(images.map((entry) => [entry.id, entry]));
  const drawingEntries = drawings(document);
  const drawingById = new Map(drawingEntries.map((entry) => [entry.id, entry]));
  const geom = drawingEntries.length
    ? drawingGeometry(drawingEntries)
    : undefined;
  const regionById = new Map(page.regions.map((region) => [region.id, region]));
  const projection = page.regions.length ? project(page) : undefined;
  const modelIds = new Set((page.models ?? []).map((model) => model.id));
  const plotIds = new Set(page.plots.map((plot) => plot.id));

  const kindSet = new Set<TransformSourceKind>();
  const overlappingDrawingsSet = new Set<string>();
  const overlappingImagesSet = new Set<string>();

  for (const id of unique) {
    const img = imageById.get(id);
    if (img) {
      kindSet.add("image");
      for (const drawingId of overlappingDrawingIds(document, img))
        overlappingDrawingsSet.add(drawingId);
      continue;
    }
    const drawing = drawingById.get(id);
    if (drawing && geom) {
      kindSet.add("drawing");
      const box = geom.bounds(drawing);
      for (const imageId of overlappingReferenceImageIds(document, box))
        overlappingImagesSet.add(imageId);
      continue;
    }
    const region = regionById.get(id);
    if (region) {
      if (region.data || region.indexedCsv) kindSet.add("dataset");
      else if (projection?.kinds[id] === "note") kindSet.add("note");
      else kindSet.add("equation");
      continue;
    }
    if (modelIds.has(id)) {
      kindSet.add("model");
      continue;
    }
    if (plotIds.has(id)) {
      kindSet.add("plot");
    }
  }

  const focusIds = [
    ...new Set([...unique, ...overlappingImagesSet, ...overlappingDrawingsSet]),
  ];
  const hasVisual =
    kindSet.has("image") ||
    kindSet.has("drawing") ||
    overlappingImagesSet.size > 0 ||
    overlappingDrawingsSet.size > 0;
  const hasImage = kindSet.has("image") || overlappingImagesSet.size > 0;
  const hasDataset = kindSet.has("dataset");
  const hasNote = kindSet.has("note");
  const hasMath = kindSet.has("equation") || kindSet.has("model");

  const transforms: CanvasTransform[] = [];
  const push = (item: CanvasTransform) => {
    if (!transforms.some((existing) => existing.id === item.id))
      transforms.push(item);
  };

  if (hasVisual) {
    push({
      id: "visual-to-block-diagram",
      label: "→ System block diagram",
      description:
        "Turn this sketch or reference image into live wired System Blocks with variants & gates",
      prompt: `Inspect the selected visual(s) and markup with look_at_canvas, then translate the subsystems and signal/power/thermal flows into live wired System Blocks using canvasSystem (action: addBlock, connectWire, saveDesign) with explicit typed ports, units, polymorphic variants, and pass/fail gates. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    push({
      id: "visual-to-equations",
      label: "→ Equations & gates",
      description:
        "Extract variables, units, relations, and checks from this visual and markup",
      prompt: `Inspect the selected visual(s) and markup with look_at_canvas, then translate the engineering intent into live Manifold equations with explicit units and pass/fail checks. Tag every inferred input with setQuantitySpec provenance (datasheet, estimate, or first-principles). ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    push({
      id: "visual-to-2d-geometry",
      label: "→ Parametric 2D blueprint",
      description:
        "Convert this sketch or marked-up image into draggable 2D geometry with clearances",
      prompt: `Inspect the selected visual(s) and markup with look_at_canvas, then create a live parameterized 2D geometry blueprint and driving dimensional equations with units and clearance checks. Tag estimated dimensions with setQuantitySpec provenance (estimate or datasheet). ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    if (hasImage) {
      push({
        id: "image-to-curve",
        label: "→ Digitize curve / table",
        description:
          "Read plotted points or tabular specs from this image into a live lookup curve",
        prompt: `Inspect the reference image and any axis/point markup with look_at_canvas. Extract the plotted curve or table into a clean CSV dataset or live interp() lookup curve with explicit units and datasheet provenance. ${KEEP_SOURCE_RULE}`,
        autoSubmit: true,
      });
    }
    push({
      id: "to-model",
      label: "→ Subsystem model",
      description:
        "Promote this sketch, markup, and nearby context into a port-bound model",
      prompt: `Inspect the selected visual(s), markup, and related context, then build a clean, reusable Manifold subsystem model with explicit input/output ports, units, and checks. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
  }

  if (hasDataset) {
    push({
      id: "calibrate-to-bench",
      label: "→ Calibrate to bench data",
      description:
        "Fit model parameters against this bench CSV and tag bench-calibrated inputs",
      prompt: `Inspect the selected bench dataset and any nearby equations/models. Calibrate model parameters to the measured data, show residuals or overlay plots, and tag fitted inputs with setQuantitySpec provenance (bench-calibrated). ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    push({
      id: "csv-to-curve",
      label: "→ Empirical lookup curve",
      description:
        "Create a live interp() curve or linked visualization from this dataset",
      prompt: `Inspect the selected dataset columns and units, then create a clean linked visualization or empirical interp() lookup curve ready to bind into worksheet equations. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
  }

  if (hasNote && !hasVisual) {
    push({
      id: "note-to-equations",
      label: "→ Equations & constraints",
      description:
        "Turn this note or engineering brief into live unit-checked math and gates",
      prompt: `Read the selected note(s) and translate the engineering requirements, assumptions, and physics into live Manifold equations with units and explicit pass/fail constraints. Tag assumed inputs with setQuantitySpec (estimate or first-principles). ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
  }

  if (hasMath) {
    push({
      id: "to-model",
      label: "→ Reusable model",
      description:
        "Encapsulate these equations into a clean subsystem model with ports",
      prompt: `Organize the selected equations into a clean Manifold subsystem model with clear input/output ports, units, and summary checks. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    push({
      id: "to-design-space",
      label: "→ Design space & Pareto",
      description:
        "Set up a live trade space, sensitivity view, or Pareto sweep over these equations",
      prompt: `Inspect the selected equations, inputs, and constraints, then place a live design-space / Pareto exploration view highlighting key tradeoffs and feasibility margins. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
    push({
      id: "to-summary",
      label: "→ Decision summary",
      description:
        "Distill these calculations into a clean executive / answer view",
      prompt: `Synthesize the selected calculations, margins, and sensitivities into a concise decision summary or answer view linked to the live equations. ${KEEP_SOURCE_RULE}`,
      autoSubmit: true,
    });
  }

  push({
    id: "custom",
    label: "Custom transform…",
    description:
      "Describe any transformation for this selection in your own words",
    prompt: "",
    autoSubmit: false,
  });

  return Object.freeze({
    focusIds: Object.freeze(focusIds),
    kinds: Object.freeze([...kindSet]),
    overlappingDrawings: Object.freeze([...overlappingDrawingsSet]),
    overlappingImages: Object.freeze([...overlappingImagesSet]),
    suggestedTransforms: Object.freeze(transforms),
  });
}
