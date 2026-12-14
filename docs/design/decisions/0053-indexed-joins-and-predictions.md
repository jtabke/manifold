# 0053 Indexed joins and predictions

Status: Proposed

Date: 2026-12-14

## Context

Comparing measurements with a model often requires matching records from
instruments with different sample rates. Embedded tables support this,
but extracting a range loses the connection to the rest of the source.
[Live quantities](0052-live-indexed-quantities.md) and linked selections
need the same values that produced the chart.

## Decision

Store a lookup region ID, key columns, return columns and matching method
in the analysis. Store a model as worksheet input and output IDs with a
column and optional input unit. The host resolves snapshots and compiles
only the active worksheet definitions needed for that response. Keep
these dependencies in worker requests and cache keys. Never accept them
as user-supplied executable plans or include them in the saved analysis.

Stream the primary source. Build a unique-key index of the requested
lookup fields and preserve the original lookup row numbers. Share matching
rules with embedded tables. Apply the model to a projected or joined value
using the worksheet row solver, then evaluate formulas and filters. Do the
same for a linked selection driver. Reuse identical lookup indexes within
one scan. Quantities consume matching observations before aggregation.

For live calibration, order scans by the quantities used by each model,
including the selection driver. Only pass an upstream reading to a model
when its complete request still matches. Pending inputs invalidate
downstream results immediately. Detect cycles before submitting work and
report them without iterating.

## Consequences

The primary file needs no in-memory copy. Lookup memory grows with unique
keys and selected fields. Linear interpolation sorts numeric keys and
requires bracketing observations. Consider a disk-backed index if this
becomes a bottleneck. Duplicate keys fail the scan. Missing samples
and invalid model evaluations leave gaps.

Lookup refresh remaps dependent projections by header in one transaction.
Worksheet edits and scenario changes invalidate dependent calculations.
Recovery validates references without requiring a solved worksheet. A
broken model can be repaired without losing its analysis.

## Validation and review

Exercise the [power comparison](../../guides/live-table.md#join-csvs-and-evaluate-a-worksheet-model)
through canvas and agent workflows. Check unit conversion, unsorted and
missing keys, provenance, million-row predictions, linked selections,
reordered headers, stale results, dependency deletion, scenario switching,
recovery, guarded edits and Undo.
