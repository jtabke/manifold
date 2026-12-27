import assert from "node:assert/strict";
import { archive } from "../src/regions/artifacts.ts";
import {
  createHeadlessWorkspace,
  openHeadlessWorkspace,
} from "../src/headless.ts";
import {
  canvasAgentCapabilities,
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "../src/agentCanvas.ts";
import { sessionOf } from "../src/headlessSessions.ts";
import {
  addReferenceImageStroke,
  canvasAssetCount,
  clearReferenceImageStrokes,
  createReferenceImage,
  deleteReferenceImages,
  editReferenceImage,
  overlappingDrawingIds,
  overlappingReferenceImageIds,
  readCanvasAsset,
  referenceImages,
  validateCanvasAsset,
  validateReferenceImage,
} from "../src/regions/referenceImages.ts";
import {
  createDerivation,
  deleteDerivations,
  derivations,
  refreshDerivation,
  staleSourcesForDerivation,
} from "../src/regions/derivations.ts";
import { createDrawing } from "../src/regions/drawing.ts";

// Valid 1x1 transparent PNG in base64
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const sampleInput = (overrides = {}) => ({
  name: "MOSFET Thermal Curve",
  mimeType: "image/png",
  data: TINY_PNG,
  naturalWidth: 800,
  naturalHeight: 600,
  width: 400,
  height: 300,
  opacity: 1,
  locked: false,
  note: "Datasheet Fig. 4",
  ...overrides,
});

// 1. Validation & invalid rejection (SVG blocked, bad base64, bounds, extra fields)
validateCanvasAsset({
  mimeType: "image/png",
  data: TINY_PNG,
  naturalWidth: 800,
  naturalHeight: 600,
});
assert.throws(
  () =>
    validateCanvasAsset({
      mimeType: "image/svg+xml",
      data: TINY_PNG,
      naturalWidth: 100,
      naturalHeight: 100,
    }),
  /PNG, JPEG or WebP/,
);
assert.throws(
  () =>
    validateCanvasAsset({
      mimeType: "image/png",
      data: "not valid base64!!!",
      naturalWidth: 100,
      naturalHeight: 100,
    }),
  /bounded base64/,
);
assert.throws(
  () =>
    validateReferenceImage({
      document: "doc-1",
      assetId: "asset:0123456789abcdef",
      name: "   ",
      mimeType: "image/png",
      naturalWidth: 100,
      naturalHeight: 100,
      width: 200,
      height: 150,
    }),
  /1–160 characters/,
);
assert.throws(
  () =>
    validateReferenceImage({
      document: "doc-1",
      assetId: "asset:0123456789abcdef",
      name: "Too small",
      mimeType: "image/png",
      naturalWidth: 100,
      naturalHeight: 100,
      width: 20,
      height: 150,
    }),
  /80–2400/,
);
assert.throws(
  () =>
    validateReferenceImage({
      document: "doc-1",
      assetId: "asset:0123456789abcdef",
      name: "Extra field",
      mimeType: "image/png",
      naturalWidth: 100,
      naturalHeight: 100,
      width: 200,
      height: 150,
      extraField: true,
    }),
  /Unknown contract field/,
);

// 2. Content-addressed asset deduplication (R02) + attached local-space markup + Undo/Redo
const workspace = createHeadlessWorkspace();
const session = sessionOf(workspace);
const imageId = createReferenceImage(session, sampleInput(), {
  x: 100,
  y: 120,
});
assert.equal(referenceImages(session.document).length, 1);
assert.equal(canvasAssetCount(session.document), 1);

// Placing a second copy of the exact same PNG shares the same canvas-asset@1 item!
const secondImageId = createReferenceImage(
  session,
  sampleInput({ name: "Curve Copy" }),
  { x: 560, y: 120 },
);
assert.equal(canvasAssetCount(session.document), 1);
assert.equal(
  referenceImages(session.document)[0].image.assetId,
  referenceImages(session.document)[1].image.assetId,
);

const findImg = (id) =>
  referenceImages(session.document).find((e) => e.id === id);

// Attached local-space markup moves with the image and never duplicates the asset
addReferenceImageStroke(session, findImg(imageId), {
  id: "s-1",
  color: "#f59e0b",
  width: 2.5,
  points: [
    { u: 0.2, v: 0.3 },
    { u: 0.7, v: 0.5 },
  ],
  label: "T_amb = 58 C",
});
assert.equal(findImg(imageId).image.strokes.length, 1);
assert.equal(canvasAssetCount(session.document), 1);

// Draw overlapping canvas ink and one far away
const overDrawing = createDrawing(
  session,
  {
    kind: "pen",
    color: "#ff5500",
    width: 3,
    points: [
      { x: 150, y: 160, pressure: 0.7 },
      { x: 240, y: 200, pressure: 0.7 },
    ],
    text: "",
    start: null,
    end: null,
  },
  { x: 0, y: 0 },
);
const farDrawing = createDrawing(
  session,
  {
    kind: "pen",
    color: "#00aa88",
    width: 3,
    points: [
      { x: 1400, y: 1400, pressure: 0.7 },
      { x: 1500, y: 1450, pressure: 0.7 },
    ],
    text: "",
    start: null,
    end: null,
  },
  { x: 0, y: 0 },
);
assert.deepEqual(overlappingDrawingIds(session.document, findImg(imageId)), [
  overDrawing,
]);
assert.deepEqual(
  overlappingReferenceImageIds(session.document, {
    x: 140,
    y: 150,
    width: 120,
    height: 60,
  }),
  [imageId],
);

// Edit, Undo/Redo, and clear strokes
editReferenceImage(session, findImg(imageId), {
  image: { locked: true, opacity: 0.55, name: "Thermal Curve Rev B" },
  at: { x: 140, y: 150 },
});
const edited = findImg(imageId);
assert.equal(edited.image.locked, true);
assert.equal(edited.image.opacity, 0.55);
assert.equal(edited.image.name, "Thermal Curve Rev B");
assert.equal(edited.view.x, 140);
assert.equal(canvasAssetCount(session.document), 1);

session.undo();
assert.equal(findImg(imageId).image.locked, false);
assert.equal(findImg(imageId).view.x, 100);
session.redo();
assert.equal(findImg(imageId).image.locked, true);

// 3. First-class stale-aware canvas-derivation@1 lineage
const eqId = session.create({ x: 600, y: 400 });
session.write(eqId, "T_j = 58 °C + 45 W * 1.2 K/W");
const drvId = createDerivation(session, {
  sourceIds: [imageId],
  targetIds: [eqId],
  intent: "Extract thermal model from datasheet + markup",
  summary: "T_j calculation",
});
assert.equal(derivations(session.document).length, 1);
assert.equal(
  staleSourcesForDerivation(session.document, derivations(session.document)[0])
    .length,
  0,
);

// Adding new attached markup to the source image immediately flags the derivation STALE!
addReferenceImageStroke(session, findImg(imageId), {
  id: "s-2",
  color: "#ef4444",
  width: 3,
  points: [
    { u: 0.4, v: 0.6 },
    { u: 0.8, v: 0.7 },
  ],
  label: "Change T_amb to 75 C",
});
const stale = staleSourcesForDerivation(
  session.document,
  derivations(session.document)[0],
);
assert.equal(stale.length, 1);
assert.equal(stale[0].sourceId, imageId);
assert.equal(stale[0].reason, "revised");

// Refreshing the derivation re-pins the updated source revision and clears staleness
refreshDerivation(session, derivations(session.document)[0], {
  summary: "Updated for 75 C markup",
});
assert.equal(
  staleSourcesForDerivation(session.document, derivations(session.document)[0])
    .length,
  0,
);

// Portable .manifold archive roundtrip preserves deduplicated asset, attached strokes, and derivation
const saved = archive(session.native());
const reopened = await openHeadlessWorkspace(saved);
const reopenedDoc = sessionOf(reopened).document;
const reopenedImages = referenceImages(reopenedDoc);
const reopenedPrimary = reopenedImages.find((e) => e.id === imageId);
assert.equal(reopenedImages.length, 2);
assert.equal(canvasAssetCount(reopenedDoc), 1);
assert.equal(reopenedPrimary.image.name, "Thermal Curve Rev B");
assert.equal(reopenedPrimary.image.strokes.length, 2);
assert.equal(
  readCanvasAsset(reopenedDoc, reopenedPrimary.image.assetId).data,
  TINY_PNG,
);
assert.equal(derivations(reopenedDoc).length, 1);
assert.equal(
  staleSourcesForDerivation(reopenedDoc, derivations(reopenedDoc)[0]).length,
  0,
);

// Clear strokes & delete
clearReferenceImageStrokes(session, findImg(imageId));
assert.equal(findImg(imageId).image.strokes.length, 0);
deleteDerivations(session, [drvId]);
assert.equal(derivations(session.document).length, 0);
deleteReferenceImages(session, [imageId, secondImageId]);
assert.equal(referenceImages(session.document).length, 0);
session.undo();
assert.equal(referenceImages(session.document).length, 2);
assert.notEqual(farDrawing, overDrawing);

// 4. Agent parity: capability discovery, inspect_canvas (no base64 leak), editCanvasWorkspace
const topic = canvasAgentCapabilities({ topic: "canvas" });
assert.ok(topic.details.operations.includes("addReferenceImage"));
assert.ok(topic.details.operations.includes("updateReferenceImage"));
assert.ok(topic.details.operations.includes("canvasPatch"));
assert.ok(topic.details.operations.includes("deleteReferenceImage"));
assert.ok(topic.details.operations.includes("recordDerivation"));
assert.ok(topic.details.operations.includes("deleteDerivation"));
assert.ok(topic.details.guidance.includes("referenceImages"));

const agentWorkspace = createHeadlessWorkspace();
const added = editCanvasWorkspace(agentWorkspace, {
  expectedDocumentId: agentWorkspace.read().id,
  edits: [
    {
      operation: "addReferenceImage",
      name: "Enclosure CAD Section",
      mimeType: "image/png",
      data: TINY_PNG,
      naturalWidth: 640,
      naturalHeight: 480,
      width: 320,
      height: 240,
      note: "Top view clearance",
      at: { x: 80, y: 90 },
      as: "cad",
    },
    {
      operation: "canvasPatch",
      target: "$cad",
      patch: { lens: "overlay" },
      addStroke: {
        id: "m-1",
        color: "#f59e0b",
        width: 2,
        points: [
          { u: 0.1, v: 0.2 },
          { u: 0.5, v: 0.6 },
        ],
        label: "gap >= 3 mm",
      },
    },
    {
      operation: "createEquation",
      text: "gap = 4 mm",
      at: { x: 460, y: 90 },
      as: "gapEq",
    },
    {
      operation: "canvasPatch",
      target: "$gapEq",
      addStroke: {
        id: "eq-m-1",
        color: "#c5a2f0",
        width: 2,
        points: [
          { u: 0.05, v: 0.5 },
          { u: 0.95, v: 0.5 },
        ],
        label: "Verify tolerance",
      },
    },
    {
      operation: "recordDerivation",
      sources: ["$cad"],
      targets: ["$gapEq"],
      intent: "Extract clearance from marked-up CAD section",
      as: "drv",
    },
  ],
});
assert.ok(added.aliases.cad);
assert.ok(added.aliases.drv);

const inspected = inspectCanvasWorkspace(agentWorkspace, {
  contextHierarchy: true,
});
assert.equal(inspected.canvas.referenceImages.length, 1);
const summary = inspected.canvas.referenceImages[0];
assert.equal(summary.id, added.aliases.cad);
assert.equal(summary.lens, "overlay");
assert.equal(summary.attachedStrokeCount, 1);
assert.deepEqual(summary.attachedLabels, ["gap >= 3 mm"]);
assert.equal(
  "data" in summary,
  false,
  "inspect_canvas must not leak raw base64",
);
assert.equal(inspected.canvas.derivations.length, 1);
assert.equal(inspected.canvas.derivations[0].isStale, false);
assert.equal(inspected.canvas.objectMarkups.length, 1);
assert.equal(inspected.canvas.objectMarkups[0].targetId, added.aliases.gapEq);
assert.deepEqual(inspected.canvas.objectMarkups[0].labels, [
  "Verify tolerance",
]);
assert.ok(inspected.canvas.contextHierarchy.contexts.length >= 1);
assert.equal(
  inspected.canvas.contextHierarchy.contexts[0].quantities.some(
    (q) => q.symbol === "gap" && q.status === "inherited",
  ),
  true,
);

// Mutating the image via agent marks the derivation stale in inspect_canvas
editCanvasWorkspace(agentWorkspace, {
  expectedDocumentId: agentWorkspace.read().id,
  edits: [
    {
      operation: "updateReferenceImage",
      image: added.aliases.cad,
      opacity: 0.6,
    },
  ],
});
assert.equal(
  inspectCanvasWorkspace(agentWorkspace).canvas.derivations[0].isStale,
  true,
);

// Refresh derivation via agent clears staleness
editCanvasWorkspace(agentWorkspace, {
  expectedDocumentId: agentWorkspace.read().id,
  edits: [
    {
      operation: "recordDerivation",
      derivation: added.aliases.drv,
      sources: [added.aliases.cad],
      targets: [added.aliases.gapEq],
      intent: "Refreshed clearance from updated CAD markup",
    },
  ],
});
assert.equal(
  inspectCanvasWorkspace(agentWorkspace).canvas.derivations[0].isStale,
  false,
);

// Invalid agent edits are rejected cleanly
assert.throws(
  () =>
    editCanvasWorkspace(agentWorkspace, {
      expectedDocumentId: agentWorkspace.read().id,
      edits: [
        {
          operation: "addReferenceImage",
          name: "Bad SVG",
          mimeType: "image/svg+xml",
          data: TINY_PNG,
          naturalWidth: 100,
          naturalHeight: 100,
          width: 100,
          height: 100,
          at: { x: 0, y: 0 },
        },
      ],
    }),
  /PNG, JPEG or WebP/,
);

// Agent delete
editCanvasWorkspace(agentWorkspace, {
  expectedDocumentId: agentWorkspace.read().id,
  edits: [
    { operation: "deleteDerivation", derivation: added.aliases.drv },
    { operation: "deleteReferenceImage", image: added.aliases.cad },
  ],
});
assert.equal(
  inspectCanvasWorkspace(agentWorkspace).canvas.referenceImages.length,
  0,
);
assert.equal(
  inspectCanvasWorkspace(agentWorkspace).canvas.derivations.length,
  0,
);

// 5. Universal "Transform anything" discovery & agent parity (transformIds)
const transformWs = createHeadlessWorkspace();
const transformSession = sessionOf(transformWs);
const tImg = createReferenceImage(transformSession, sampleInput(), {
  x: 100,
  y: 100,
});
const tInk = createDrawing(
  transformSession,
  {
    kind: "pen",
    color: "#ff5500",
    width: 3,
    points: [
      { x: 130, y: 140, pressure: 0.7 },
      { x: 220, y: 180, pressure: 0.7 },
    ],
    text: "",
    start: null,
    end: null,
  },
  { x: 0, y: 0 },
);
const tEq = transformSession.create({ x: 600, y: 100 });
transformSession.write(tEq, "P = 45 W");
const tNote = transformSession.create({ x: 600, y: 180 });
transformSession.write(tNote, "Heatsink must fit 1U height");

const fromInk = inspectCanvasWorkspace(transformWs, {
  transformIds: [tInk],
}).canvas.transformContext;
assert.ok(fromInk.focusIds.includes(tInk));
assert.ok(fromInk.focusIds.includes(tImg));
assert.deepEqual(fromInk.overlappingImages, [tImg]);
assert.ok(
  fromInk.suggestedTransforms.some((t) => t.id === "visual-to-equations"),
);

const fromMath = inspectCanvasWorkspace(transformWs, {
  transformIds: [tEq, tNote],
}).canvas.transformContext;
assert.ok(fromMath.kinds.includes("equation"));
assert.ok(fromMath.suggestedTransforms.some((t) => t.id === "to-model"));
assert.ok(fromMath.suggestedTransforms.some((t) => t.id === "custom"));

assert.throws(
  () => inspectCanvasWorkspace(transformWs, { transformIds: [] }),
  /1–128 transform object IDs/,
);

console.log("check-reference-images: ok");
