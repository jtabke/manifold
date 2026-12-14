# 0049 Local indexed CSV snapshots

Status: Proposed

Date: 2026-12-13

## Context

The worksheet evaluates bounded rectangular tables and keeps their values
in revision history. A million-row source needs inexpensive navigation,
charting and focused reads even when the input exceeds the entire recovery
budget. Increasing the worksheet budget would retain all rows in the
interactive process. Referencing a live file alone would make Undo depend
on external edits.

## Decision

Stream a chosen CSV into a new immutable browser-local snapshot. Store
column blocks in IndexedDB under the snapshot key, column and last source
row. Publish the manifest after all blocks succeed. The document accepts
a descriptor and optional view in one session edit. The descriptor contains
the name, size, ordered headers, record count, key and content digest.
Version 1 chains SHA-256 over the previous 32-byte digest and the next
1 MiB of raw bytes, starting with 32 zero bytes. The final block may be
short. A file handle is separate, scoped to local workspace and snapshot,
and used only for a user-initiated refresh.

Keep ordinary embedded CSVs and exact extracts on the existing worksheet
path. Automatic import selects local storage above 8 MiB or when the table
exceeds the existing materialization budget. Users can explicitly link
smaller files. The [canvas guide](../../guides/live-table.md#size-and-responsiveness)
describes the user-facing contract.

A scheduled worker scans selected columns for the requested source range,
retaining actual endpoints and extrema in row order. Presentation and
[agent inspection](../../reference/mcp.md) use the same sampler. A chart
sample never substitutes for an exact extract. The renderer requests only
the visible table window. Agents resolve an existing region ID and page
their reads. A staged extract checks that the document and authority are
still current before committing.

## Consequences and verification

Native files retain the local descriptor, chart settings and any embedded
extracts. On a new device the user reconnects the source. A failed refresh
leaves the prior snapshot intact. A successful edit keeps its predecessor
available for Undo. Keeping prior versions costs disk space. Cancellation
removes staged blocks, though abrupt process termination can leave orphans.
Future reclamation must account for older saved files and shared sources.
Browser quota, unusually long individual fields and the size of the header
list remain practical constraints.

Exercise chunk boundaries, UTF-8 and quoted records, interruption, missing
storage, changed headers, local recovery, portable provenance, stale agent
reads and Undo. The Chromium regression navigates a million rows, reveals
an outlier and refreshes a linked file after reload.
