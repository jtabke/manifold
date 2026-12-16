# 0059 System graph

Status: Proposed

Date: 2026-12-15

## Context

Dimensions permit connections between signals with different physical meanings.
A replacement can appear to improve performance by omitting a required
component. Different components also introduce different tuning parameters.

## Decision

Derive the component graph from the active worksheet and the saved problem's
objective and requirement paths. Identify models and ports by existing IDs.
A component must contribute through a member other than a forwarded route or
an interface input to be active. This lets an existing output forward a
replacement's calculation while preserving downstream references.

Store optional rules on the problem. Match explicitly typed ports on direct
connections, check directional substitution lists, and evaluate participation
requirements and mutual exclusions on the complete proposed graph. Permit
saving rules that expose a conflict in an existing design so that a search
can find a repair. Reject violating proposals and report the reason.

Keep the problem's ordinary parameter axes intact. For each architecture
search run, extend the axes with the component-specific settings whose
model and input contribute. Store physical bounds and dimensions. Recheck
the effective axes and values on the staged graph before saving a candidate.
Amend the replay rule in decision 0058 by grouping runs with the same
variable IDs before replay. Compare all groups on the same objective scores.

## Alternatives and consequences

Inferring compatibility entirely from units loses distinctions such as
electrical and shaft power. A fixed component catalog would require prior
knowledge of each application. Open type labels and explicit rules place
responsibility for the engineering assumptions with the author. Requiring
a component establishes participation, not a particular causal path. A
worksheet must still encode the relevant equations and constraints.

## Validation and review

Exercise role changes, conflicts and compatible combinations through the
browser and agent tools. Check that optional parameters are absent from
unrelated runs, that inputs and stress settings are rechecked on save,
and that rules survive problem edits, Undo, and native round trips.
