# 0057 Architecture scenarios

Status: Proposed

Date: 2026-12-15

## Context

A parameter sweep assumes a fixed system. Replacing a component by editing
the shared equations changes the reference system too. Copying a workspace
produces a second set of studies and results that can drift independently.

## Decision

Use a scenario override to connect a public worksheet port to an existing
quantity. Pin the symbol to its region ID with the worksheet link mechanism.
Check the entire set of routes for unit compatibility, cycles, downstream
errors and the saved problem's required inputs before publishing anything.
Keep the worksheet graph, scenarios and study as the source of truth.

Evaluate both systems on the same saved cases and grid. Compare outcomes at
the same coordinates and expose both sets of margins on demand. Mark missing
or mismatched results unresolved. Do not infer uncertainty performance or
filtered eligibility from this comparison.

## Alternatives and consequences

A second graph editor and solver would have to reproduce the worksheet's unit
handling, links, plot bindings and scenario edits. Reusing the worksheet allows
a saved design to inherit the alternative's connections while retaining edits
to shared equations. The alternative is a live scenario, so editing shared
equations can change both results. Preserving a historical calculation still
requires saving a workspace snapshot. Promotion of input values cannot express
a change to shared equations. Use the scenario selector for a routed system.

## Validation and review

Check multi-output substitution, adverse cases, cycle and unit errors, retained
plots, downstream studies, rename, Undo and reload. Review the routes and
paired calculations through the dialog, CLI and live assistant. Revisit the
representation for components that cannot be expressed as scalar worksheet
equations or need independent revisions in each scenario.
