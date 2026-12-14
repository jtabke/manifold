# 0047 Live canvas views

Status: Proposed

Date: 2026-12-13

## Context

A [portable investigation](0046-portable-investigations.md) belongs to one
source. Engineers also need to compare predictions with measurements while
editing assumptions. Copying a result into a separate table would lose
the relationship when the model changes.

## Options

A separate dashboard document would require synchronizing definitions,
edits and selection. Storing a new calculation for every chart would also
duplicate row identity. A worksheet region can carry a list of presentations
and reuse the worksheet's existing revision owner.

## Decision

Use a movable region with stable panel IDs and explicit references to
worksheet sources. A view may contain different queries of different
sources. Its label is excluded from the worksheet parser. It can be
duplicated independently or with the source regions. Composition of views
copies their panel specifications with fresh panel IDs. There are no nested
view dependencies.

The [live table interface](../../guides/live-table.md) projects a query
into columns with units, nullable values and contributing original records.
Each row identifies its source using the dataset ID and one-based row number.
This interface can supply future renderers without handing them mutation
authority. The existing worksheet parser and prepared solver own expressions.
The last interactive probe in a view can preview an assignment for readouts,
response plots and table predictions without writing it back.

Agents and people edit the same specifications. Selection, layout and
content use ordinary guarded revisions. Validate source identity and
structure during recovery. Check new queries against current definitions
on authoring. A subsequent equation error must allow opening, inspecting
and repairing the file. Consumers display an unavailable result on failure.

## Consequences

There is one explicit lookup per panel with unique lookup keys. Formulas
refer to ordered columns. Changing an earlier step may require updating
later references. A chart and table may use independent queries while
retaining the same selection. Portable HTML includes entire referenced
tables and the definitions needed for the saved view. This makes filtered
records readable. Sharing requires an explicit action after review.
The file has a fixed bundled reader and inert JSON data. It cannot write to
the original workspace.

## Validation and review

Exercise query results, malformed fields, joins, row provenance, stale
transactions, permissions, source deletion, Undo, reload and actual offline
interaction. Revisit query composition and execution scheduling with larger
workloads. The [visualization comparison](../../ecosystem-and-roadmap.md#visualization-comparison)
still requires participants.
