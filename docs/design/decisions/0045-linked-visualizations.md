# 0045 Linked visualizations

Status: Proposed

Date: 2026-12-13

Related work includes [canvas tabs](0044-canvas-navigation-tabs.md) and
[the visualization comparison](../../ecosystem-and-roadmap.md#visualization-comparison).

## Context

A user can ask an agent for an interactive HTML chart with bespoke controls.
A native chart earns its place when the engineer can change the question,
check the source and continue editing without reconstructing the model.
A color palette should never decide how many equations a plot can show.

## Options

Keeping separate editors for every chart would keep each implementation
small and repeat the work of mapping columns, projecting values and checking
units. Embedding generated HTML offers a much wider design space. It also
requires a contract for getting current values, returning selections and
identifying which revision a result came from.

## Decision

Give the user a choice of views at the source. Store the choice and its
bindings. Derive the values when the source changes. Allow a mark per output
and choose a compatible arrangement when dimensions differ. Keep axes,
column mappings and display units editable. Keep a path from a mark to the
underlying record, equation or scenario.

- Worksheet plots refer to existing input and output IDs. Each sample solves
  the requested outputs together. A step changes the drawing between samples.
  It does not change the equation, constraint evaluation or solver.
- Design comparison uses each scenario's own inputs, including differences
  outside the swept variable. Keep response settings while showing designs.
  A missing solution is unavailable. Only evaluated checks can show a pass.
- CSV charts refer to the original dataset and column positions. Keep row
  order, missing records and interval membership inspectable. A chart alone
  creates no new engineering dependency.
- Manual and agent edits share commands, conflict handling, validation and
  Undo. Navigation and hover stay personal. A chart cannot grant permissions,
  run a computation job or change an observation.

Reuse the common vocabulary and picker. Keep source-specific derivations
independent. Add a new mark wherever its meaning is clear. If a useful
combination cannot be shown, first consider conversion, separate scales,
scrolling or paging. Explain precision, unit and resource constraints at the
point of use.

## Consequences

Existing plots and imported tables keep their defaults. The inline legend
can give way to a larger renderer without changing the set of outputs. The
worksheet and CSV still have their existing document and import budgets.
Direct CSV views read all records. The existing overlay samples a subset of
large datasets and reports omissions. Checked evidence remains separate.

This change supports a specific set of native marks. For future custom views,
start with typed series, row IDs and selection events that a dashboard can
reuse. Evaluate an isolated custom renderer against those same operations.
Keep its code separate from document mutation and permission decisions.
Cross-document views will also need explicit source revisions and stale
states. Neither extension ships with this decision.

## Validation and review

Run the [comparison protocol](../../ecosystem-and-roadmap.md#visualization-comparison).
Revisit the representation if engineers need to duplicate inputs to build
useful views, if an agent loses the connection to a source, or if an HTML
artifact is easier to maintain through the same changes. Review remains open.
