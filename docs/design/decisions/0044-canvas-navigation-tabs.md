# 0044 Personal canvas tabs and comparison

Status: Proposed

## Context

Model navigation needs a fast return path to another part of the worksheet.
Restoring an authored viewpoint also restores positions and group membership.
Doing that on every tab switch could move work and create unwanted Undo steps.

## Decision

Store up to twelve named views alongside the existing per-document local
navigation memory. Each captures a model scope, camera, selection and history.
The active canvas keeps its existing editor and session. Switching finishes
the current edit through the existing edit guards. A comparison pane reads
the same live worksheet projection and has an independent camera. Choosing a
comparison object transfers editing to the existing primary canvas.

Dashboard tabs store an ordered list of model IDs in the same local memory.
They render live model exteriors and derive connections from worksheet bindings.
They use the full pane and return to a worksheet tab for source editing.
Agents can read the card order and connections through tab inspection.

The optional Inspector uses the personal dock. A plot can reveal its sources,
samples and checks within the plot frame using a temporary local selection.
All editing still targets the original worksheet IDs. Agent inspection can
read both scopes and the related engineering data without changing personal
navigation or granting edit rights.

## Consequences

Canvas tabs stay local to this document in this browser. Shared engineering
content, Undo and portable named viewpoints keep their existing owners.
Persisted editor arrangements remain accessible through a selector. The
comparison pane uses compact representations for specialized editors and does
not start another computation or assistant connection.

## Validation and review

The tab navigation tests cover reload, selection and camera restoration,
keyboard switching, draft completion and Undo. Comparison tests cover nested
models, live changes, independent camera movement and pane swapping. Agent
tests cover discovery, paging and invalid or stale tab IDs. Revisit the
storage boundary if users need to publish curated multi-view workspaces.
