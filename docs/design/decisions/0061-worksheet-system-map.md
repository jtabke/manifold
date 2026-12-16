# 0061 Worksheet system map

Status: Proposed

Date: 2026-12-15

## Context

A saved study can span many engineering disciplines before its author defines
any component interfaces. A map restricted to explicitly placed models leaves
those studies invisible. Grouping equations by proximity would give layout
changes engineering meaning.

## Decision

Use the active worksheet projection and the same goal and requirement paths
as architecture search. Retain direct bindings and reverse links by region ID.
Use single-use chains to form branches, splitting at shared calculations,
parallel goal terms, result boundaries and authored interfaces. Name a branch
after its output. Keep shared inputs independent. Derive the map on demand
without storing a second graph or changing the worksheet.

Run a read-only preview through the design solver. Observe the nominal and
case solutions, including parameter overrides, before formatting values.
Where a named minimum or maximum selects among worksheet quantities, report
the controlling operands for each case, retaining exact ties. Leave mixed
arithmetic expressions to ordinary equation tracing. A probe and a baseline
use identical goal, constraint and case semantics.

The canvas, CLI, headless API and live agent share the same query. A probe
has no write authority. Persisting a change requires an existing worksheet
edit with its normal validation, conflict handling, approval and Undo.

## Alternatives

Requiring components up front interrupts existing work. Automatically creating
editable models would assign physical semantics to mathematical relationships,
change layout and potentially change which substitutions the solver permits.
Recomputing case values with a separate evaluator risks disagreeing with
Design Explorer on units, errors and overridden assumptions.

## Consequences

Reachability explains dependencies. A case preview tests one local change.
Neither establishes global sensitivity or validates the underlying physics.
Component substitution and synthesis continue to use authored ports. Model
rules and unsaved trials remain separate from the active worksheet trace.

## Validation and review

Check ungrouped worksheets, shared inputs, nested selectors, ties, unavailable
calculations, case overrides, compatible input units, scenario rewiring and
Undo. Compare all baseline cases with Design Explorer. Review the branching
heuristic if common problems obscure important intermediate calculations.
