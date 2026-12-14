# 0050 Full-source analysis on indexed CSV snapshots

Status: Proposed

Date: 2026-12-13

## Context

[Local CSV snapshots](0049-indexed-csv.md) can be much larger than the
worksheet recovery budget. A sample is useful for finding an excursion,
but calculating a mean from extrema would bias the result. Extracting
ranges by hand also loses the relationship between a result and the
entire source on refresh.

## Decision

Keep one analysis specification on an indexed source. Persist ordered
source indices, derived columns, filters, optional grouping and an optional
[custom visual](0048-layered-visuals-and-goal-seeking.md). The ordinary
scatter view keeps its own settings. Edits use the existing session,
review and Undo mechanisms. Refresh resolves the projection by exact
header name, so dependent formulas and visual channels keep their column
positions. Missing required headers stop the refresh atomically.

Share column planning, measurement conversion, row arithmetic, comparisons
and summaries with embedded tables. A separate scheduled worker reads
the projected columns in blocks. Each matching record contributes to
the calculation before sampling. Group order follows first appearance.
An ungrouped result retains its one-based source row. Grouped results
retain member counts. When inspecting a group, rescan the same snapshot
to return the requested contributor page. This avoids storing a list of
every member in every summary.

Sample consecutive result spans, preserving each layer's drawable
endpoints and numeric channel extrema. Record gaps for each connected
layer. The UI and agent tools use the same worker. Both can page exact
results independently of the display sample. Reuse a few recent windows
only for the same immutable source and equivalent data request.

## Consequences

Documents contain the analysis and local source descriptor. Reopening
elsewhere requires the source file. Filtering and calculation work in one
pass. Grouping retains state proportional to the number and size of distinct
keys. Distant pages and changed queries can require another scan. Joins,
sorting and model evaluation continue through the embedded table workflow.
A chart sample can omit individual records and categories. Use the results
table or a filter when each record matters.

## Validation and review

Check the [example](../../guides/live-table.md#analyze-a-local-csv) against
the embedded calculation. Cover independent layer gaps, outliers, units,
missing values, invalid edits, changed source order, cancellation and
contributor queries from the UI and agents. A million-row browser test
follows a group to the final source record after reload. Revisit the scan
strategy if high-cardinality keys or distant page requests dominate work.
