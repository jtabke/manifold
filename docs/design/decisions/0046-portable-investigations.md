# 0046 Portable investigations

Status: Proposed

Date: 2026-12-13

Related work includes [linked visualizations](0045-linked-visualizations.md),
[portable work](../portability.md) and [agent inspection](../../reference/mcp.md#inspect-and-edit-investigations).

## Context

Engineers need to compare related views, follow a point back to an observation
and test an alternative. A recipient should be able to move the same controls
without installing the application. The source must stay editable after the
presentation has been handed off.

## Options

Storing one copy of the data per view simplifies initial rendering but requires
merging subsequent edits. Saving executable HTML inside a workspace gives the
author full control over the display but also introduces code execution on
open. A source-bound view specification lets the application and a standalone
reader use the same rendering and calculation code.

## Decision

Keep the investigation on its existing dataset or live plot. Store only
the configuration and intentional selection. Store CSV columns by position
and data rows by their original one-based number. A plot uses worksheet
IDs and physical base values. Where the same axis appears on a map and a
slider, the map point owns that coordinate. Keep other previews in the
component inputs. Changing an axis or a control updates all derived readings.

Use the worksheet's prepared calculation for a grid. Sample an exact probe
independently of the contour interpolation. A gap never indicates a pass.
Contour heights persist in physical units. Use the existing scenario command
to save a chosen point as a new design. Commit the views and the optional
alternative in the same guarded transaction. An open proposal or editor
cannot overwrite a newer worksheet revision.

Use typed graphic marks and bindings for custom components. Both humans
and agents can edit the specification. A mark cannot provide a script,
element name, event handler, URL or authority to launch a computation.
Keep temporary navigation, sending questions and downloading files under
user control.

Export an interactive HTML snapshot by combining the fixed application
reader with a data block containing the investigation and its active source
definitions. Limit the snapshot to the selected source, required definitions,
measurements and related checks. Escape data separately from the script.
The page allows the bundled reader by hash and makes no network requests.
It has no native workspace owner, chat connection or file mutation path.

## Consequences

The native document remains the editable handoff. A saved probe follows
future worksheet edits. An exported file reflects the time of export and
contains readable data, including the full studied CSV even if only one row
is selected. The reader can explore that snapshot offline. Later edits require
another export. Removing a referenced input requires first releasing its
binding. A missing or unresolved value must stay visible as such.

Current investigations link records within one imported source and its
explicit measurement overlays. Joining unrelated tables or updating a
different document requires a separate mapping and revision policy.

## Validation and review

The investigation suites exercise two-input numerical values, gaps, check
status, component validation, source row identity, selection, focus, native
recovery, permission scopes, deletion guards and Undo. The browser suite
downloads and reopens real HTML files, checks offline interaction and
confirms unrelated notes and data stay out. Revisit this design after the
[comparison with agent-generated HTML](../../ecosystem-and-roadmap.md#visualization-comparison),
particularly when users cannot express an intended view or lose its provenance.
