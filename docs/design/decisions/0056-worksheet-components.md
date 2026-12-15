# 0056 Reusable models in engineering studies

Status: Proposed

Date: 2026-12-15

## Context

An independent model owns a pinned definition, numeric inputs, connections and
result requests. A worksheet owns editable quantities, equations, scenarios and
studies. Re-entering equations to study a system loses port identity and can
turn a shared upstream input into several unrelated assumptions.

## Decision

Make placement an explicit, undoable conversion into a connected worksheet.
Use the scalar adapter to resolve inputs and the pinned source to reproduce
each equation. Only the two exact built-in graphs and authored scalar equations
have worksheet translations. Reject unknown methods or unresolved connections.
Keep the original definition, instances, requests and receipts intact.

Place a separate folded worksheet model for each reached instance. Within a
placement a shared producer has one copy. An explicit worksheet binding
replaces the incoming branch at that port. A CSV observation contributes its
reviewed value. Store the instance and definition identities, both revision
IDs and the original mapping of row IDs as historical provenance. This record
does not promise that a row still exists or matches its original text.

Resolve names in each equation's original mathematics version. Rename symbols
within a prefix and verify the parsed result. Reserve names across worksheet
contexts, pin links by region ID and check dimensions and the resulting
worksheet before publishing the whole network. Apply normal worksheet editing,
search, scenario, Undo and conflict rules from that point forward.

## Alternatives and consequences

A second problem-specific solver could combine outputs for one search, but
would need parallel behavior for plots, varying inputs, scenarios and agents.
Live library updates would need a merge policy for local edits and study
assumptions. An explicit copy keeps the study reproducible and makes each
equation editable. It uses worksheet capacity, and later library changes
require a new placement. A model revision is provenance, never evidence
that the worksheet was validated against observations.

## Validation and review

Exercise reconverging paths, overrides, unit rejection, alternative contexts,
renaming, Undo and native file round trips. Compare scalar and worksheet
results for equivalent inputs. Check the CLI and live review path against
the same domain commands. Cover power, flow and structural calculations and
replay a saved multi-objective candidate. Revisit live updates when revision
comparison can identify local changes and preserve existing region identities
and assumptions across replacements.
