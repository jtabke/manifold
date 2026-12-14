# 0048 Layered visuals and goal seeking

Status: Proposed

Date: 2026-12-13

## Context

People and agents can already compose [live views](0047-live-canvas-views.md).
An unfamiliar chart should keep its source rows accessible. Dragging an
output should expose the candidate input and consequences before an edit.

## Decision

Store an ordered list of marks and column bindings on a single live query.
The shared projection supplies both the renderer and agent inspection with
the same included rows. SVG and dense canvas rendering share geometry and
the source selection model. Documents carry data only. A fixed reader
renders exported views without receiving access to document writes.

Bind goal seeking to the existing plot ID. The saved primary equation,
input and bounds define the numerical problem. Sample the worksheet,
refine extrema and crossings, then evaluate the proposed input assignment
in its actual units. Expose candidate branches and affected checks.
Transient targets remain local. The active design changes only through an
ordinary guarded edit that solves again and verifies the resulting values.

## Alternatives and consequences

An embedded script could implement new graphics but would need its own
trust, persistence and source selection contracts. Separate chart types
for every combination would duplicate axes and interaction logic. New
primitives still require renderer support. One query per chart means
separate datasets need an explicit join before sharing axes.

The scalar search keeps the other inputs fixed. It can miss roots between
samples and cannot certify infeasibility. A failed requirement is visible
and remains editable. An introduced calculation error aborts the transaction.
The numerical projection carries no checked computation receipt.

## Verification

Exercise unit conversions, discontinuities, narrow roots, multiple solutions,
scenario isolation, source preservation, layer coverage, branch choice,
offline previews and Undo through the UI and agent suites. The comparative
[user study](../../ecosystem-and-roadmap.md#visualization-comparison) remains open.
