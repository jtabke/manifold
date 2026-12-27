# 0063: Markable reference images, attached markup, and stale-aware derivations

Status: Proposed

Date: 2026-12-26

Related work includes [primitive basis](../primitive-basis.md),
[canvas extension patterns](../canvas-extension-patterns.md),
[coherent retained capacity](0031-coherent-retained-capacity-and-rescue.md), and
[live canvas assistant](0039-live-canvas-assistant.md).

## Context

Engineers often begin exploration with unstructured visual material: photos of hardware,
datasheet curves, orthographic CAD screenshots, and rough hand-drawn block diagrams.
Previously, images could only be attached transiently to the assistant composer, ink
remained detached from reference surfaces, and transformations produced unlinked targets
with no stale-source detection.

## Options

Maintaining a separate v2 canvas shell would duplicate 2D CAD, ODE, Pareto/Monte Carlo,
BOM synthesis, MCP, CLI, and browser test infrastructure. Storing base64 bytes inline on
presentation records would duplicate megabytes across revisions (`R02` in
[primitive basis](../primitive-basis.md)). Porting the three proven primitives directly
into v1’s `@manifold/foundation` document gives one cohesive canvas with full engineering
depth.

## Decision

Register three foundation schemas in `canvasSchemas`:

1. **`canvas-asset@1` (Content-addressed deduplicated media):** Stores PNG, JPEG or WebP
   bytes (no SVG, bounded to 2.5M base64 chars) once per content hash (`asset:<hex>`).
   Resizing, renaming, locking, dimming, or marking up a reference image never duplicates
   binary payloads in revision history.
2. **`canvas-reference-image@1` (`canvas-reference-image-view@1`) + attached local-space markup:**
   References `canvas-asset@1` by `assetId` and holds optional local-space normalized `[u, v]`
   `strokes` so ink drawn via **Mark up** moves and scales with the image. Renders beneath
   `DrawingCanvas` (`--z-paper-row`), and `selectionPng` / `look_at_canvas` captures the
   image together with both attached strokes and overlapping canvas drawings.
3. **`canvas-derivation@1` (Stale-aware transformation lineage):** Records
   `sources@pinnedRevision → intent → targets` using pinned foundation references. Any
   upstream edit or new markup immediately flags derived targets as stale in
   `inspect_canvas.derivations` and shows a **Re-transform** pill on the source card.

For agent parity, `inspect_canvas` exposes `referenceImages` (omitting raw base64),
`objectMarkups` (`canvas-markup@1` attached local-space ink on any canvas object),
`derivations` (with `isStale` and `staleSources`), `transformIds` context discovery, and
`contextHierarchy: true` (unified Inherited / Overridden-here scenario projection).
`editCanvas` / `agentCanvas` expose `addReferenceImage`, `updateReferenceImage`,
`deleteReferenceImage`, `recordDerivation`, `deleteDerivation`, and the orthogonal
`canvasPatch` verb (patching lenses/metadata/derivations or attaching/clearing local
markup on any object) through the same validated session commands and Undo rules.
Resumable spatial Intent Pins persist per document in local browser storage without
mutating `.manifold` files.

## Consequences

All three primitives travel portably inside `.manifold` files without external URLs or
executable handlers. Sketch-to-model translation remains strictly approval-only through
`RegionSession.prepare`; original reference images and ink stay intact as visual
provenance.

## Validation and review

`check-reference-images.mjs` exercises asset deduplication (`R02`), schema bounds and SVG
rejection, attached local-space markup, stale-derivation detection and refresh, Undo/Redo,
`.manifold` archive roundtrips, `transformIds` discovery, `inspect_canvas` metadata
projection, and headless `editCanvasWorkspace` operations.
