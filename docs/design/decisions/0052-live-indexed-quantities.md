# 0052 Live indexed quantities

Status: Proposed

Date: 2026-12-14

## Context

[Indexed analyses](0050-indexed-analysis.md) and [linked views](0051-linked-analyses.md)
let a reader select part of a large CSV. A worksheet calculation should
be able to use the selection and retain the connection when the reader
changes it. Copying sampled points loses observations. Copying a result
loses its relationship to the source. The CSV can also be missing when
someone opens a portable workspace on another device.

## Decision

Store a named quantity as a worksheet region with a stable reference to
the analysis region and a validated metric definition. Give it normal
dependency, review and Undo behavior. Bind metric arguments to projected
columns or derived outputs. Remap them during analysis edits and reject
edits that would silently drop a required column. Route edits from the
quantity back to the analysis.

Evaluate ordered transforms in file order before filters and selection,
so a brush preserves the underlying curve. Each formula can reference
earlier columns. Evaluate scalar measurements on all matching observations
before grouping, paging and chart sampling. Even when a selecting chart
keeps its full visual context, its quantities follow the selection.

The session batches quantities for each analysis into a worker scan.
Only accepted pages start work. Key the scan by source snapshot,
analysis, active selection and binding definitions. Cancel superseded
scans and check identity before publishing. Project successful unit-aware
readings into the worksheet without writing them to the document or Undo
history. A preview can reuse readings for identical dependencies.

## Consequences

Undo and reload can require fresh scans. Pending, missing and invalid
results leave dependent equations unresolved. A kept calculation can
still preserve its observed value. The built-in agent and MCP can inspect
status, preview metrics and propose the same edits as the worksheet.
The browser retains ownership of the local CSV and its access grants.

Rolling windows use memory proportional to the window size. Independent
views can still scan the same snapshot separately. Revisit scan sharing
if selection latency grows with the number of linked views.

## Validation and review

Check the [stress–strain example](../../guides/live-table.md#bind-a-live-worksheet-quantity)
from selection to equation, including a degenerate fit and Undo. Exercise
late results, reload without the source, refresh with reordered columns,
unit propagation, gaps and rolling windows across blocks. Verify agent
discovery, guarded changes and rejection of invalid bindings.
