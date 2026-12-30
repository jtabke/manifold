# 0064: Progressive system blocks, live typed wires, polymorphic variants, and Design Matrix

Status: Proposed

Date: 2026-12-27

Related work includes [primitive basis](../primitive-basis.md),
[canvas extension patterns](../canvas-extension-patterns.md), and
[markable reference images](0063-markable-reference-images-and-sketch-translation.md).

## Context

Engineers typically work top-down: sketching a block diagram with rough mass/power budgets,
refining individual blocks into unit-checked equations, swapping architectural variants
(e.g., Li-Ion vs. Series Hybrid), and comparing complete designs side-by-side. Previously,
drawing rectangles were visual-only while worksheet models required writing equations first
and lacked polymorphic in-place variants behind a shared port interface.

## Decision

Register three foundation schemas in `canvasSchemas` (`apps/canvas/src/regions/systemBlocks.ts`):

1. **`canvas-block@1` (`canvas-block-view@1`):** A progressive subsystem block with typed
   input/output ports and an array of **polymorphic variants** (`budget`, `equations`, or
   Level-2 `linked` fidelity referencing a `linkedRegionId` on the canvas) sharing the same
   external port interface. Clicking a variant chip swaps implementations live on the
   diagram without breaking wires. Blocks also support inline `+ Port`, port removal
   (auto-cleaning incident wires), inline variant rename/delete, and 1-click **To Block**
   promotion from selected drawing marks (recording a `canvas-derivation@1` lineage edge).
2. **`canvas-wire@1`:** A typed directed connection (`fromBlock.fromPort → toBlock.toPort`)
   evaluated topologically through `notebook/math.ts` with ambient worksheet and active
   operating-corner (`Page.contexts`) symbol binding. Wires inject upstream quantities
   into downstream blocks, check dimensional compatibility (`unit-mismatch` on incompatible
   units), and display live flow pills and wiring-mode banners on the canvas.
3. **`canvas-design@1`:** A named Design pinning `{ blockId → variantId }` selections.
   `evaluateDesignMatrix` evaluates all pinned designs side-by-side with automatic **System
   Rollups** (summing matching compatible output ports across ≥2 blocks, e.g., `Σ Total mass`),
   multi-corner gate pass counts across `Page.contexts`, KPI `% vs Baseline` deltas,
   `PASS/FAIL` gate summaries, and 1-click **Load**.

For agent parity without bloating the 6 KB compact capability budget, expose one orthogonal
operation `canvasSystem` (`addBlock`, `updateBlock`, `addVariant`, `deleteBlock`,
`connectWire`, `deleteWire`, `saveDesign`, `deleteDesign`) and `inspect_canvas.blockSystem`.

## Consequences

Block diagrams become live engineering instruments from Level-0 budgets through modeled
equations and multi-architecture trade comparison, travelling portably in `.manifold` files
with standard Undo/Redo.

## Validation and review

`check-system-blocks.mjs` exercises topological wire evaluation, unit-mismatch rejection,
polymorphic variant swapping, Design Matrix `% vs Baseline` deltas, `.manifold` roundtrip,
and `canvasSystem` agent parity. `check-system-blocks-browser.mjs` verifies block insertion,
interactive port wiring, variant creation, Design Matrix pinning, and reload persistence in
real Chromium.
