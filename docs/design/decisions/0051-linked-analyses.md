# 0051 Linked analyses

Status: Proposed

Date: 2026-12-13

## Context

[Indexed analyses](0050-indexed-analysis.md) can show a sample of a large
file. A selection should update a second chart or table even when its
projection, formulas, filters and grouping differ. Counting sampled marks
would give incorrect answers. Saving a list of every contributor could
make a workspace as large as the CSV.

## Decision

Each view is a normal region with its own analysis and position. An
explicit link ID connects two or more regions sharing the same immutable
snapshot. Only the selecting region stores a selection. This can be a
one-based source record, the typed keys of a group or inclusive numeric
bounds in the units of two chart columns. Selections are reviewable
document edits with shared Undo. The selecting analysis keeps its context.
Selecting in another card replaces the previous selection to avoid cyclic
filtering.

A receiving worker reads the union of needed columns. It evaluates the
selecting analysis's row formulas and filters, then the selection, before
running its own calculation. Group membership uses key equality. A
rectangle tests the mark anchor and layer eligibility on each source
record. The chart and worker share the selection predicate. Page caches
include the selection and its originating analysis.

## Consequences

Each card can be repositioned, edited or detached independently. Ordinary
duplicates start independent. Editing the selecting analysis clears the
selection. Refresh remaps every view by source header in one transaction
and clears the selection. Removing a card dissolves a remaining singleton.
A selected group label is part of the portable document. The CSV columns
stay in browser storage. Raw reads and extracts retain original row
numbering and ignore the selection.

A changed selection can require a scan per receiving analysis. Consider
sharing scans if fan-out becomes a bottleneck. Cross-file joins and
worksheet equation bindings continue to use embedded tables.

## Validation and review

Check the [linked example](../../guides/live-table.md#link-charts-and-tables),
including unsampled rows, typed composite keys, different projections,
changing the selecting card, filtered previews, refresh failure, recovery,
agent review and Undo. Reject conflicting selections and mixed snapshots.
