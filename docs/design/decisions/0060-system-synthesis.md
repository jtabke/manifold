# 0060 System synthesis

Status: Proposed

Date: 2026-12-15

## Context

A replacement pump can require a controller. The controller may require a
different signal at the battery. Searching changes already connected to the
same source misses this combination until an engineer wires it by hand.

## Decision

Start at editable model inputs that drive a saved objective or requirement.
Grow paths upstream through spare worksheet components whose outputs depend
on the selected intermediate inputs. Preserve a connected destination's
producer or find a compatible producer for a literal. Never repeat a component
on a path. Interleave path discovery with compatible combinations across
destinations and substitutions. Charge partial paths and complete proposals
against an explicit generation budget. Report incomplete coverage.

Check the full proposal with the scenario preview and system graph. A
dependency can be satisfied by the combination even when one change alone
would fail. Deduplicate equivalent route sets. Show paths, substitutions,
missing labels and exact edits before spending an optimization budget.
Optimize reviewed route sets independently alongside the active scenario.
Reuse ordinary architecture saving, permissions, conflict checks and Undo.
Canvas, live inspection, CLI and headless callers use the same generator.
Generation and optimization are read-only. No new persisted object is needed.

## Alternatives

Enumerating all port assignments spends much of the budget away from study
outputs. Predefined templates require an author to anticipate each topology.
Manual connections and ordinary architecture exploration remain available
for known designs.

## Consequences

The search depends on the placed components, their equations and the quality
of port metadata. A dimensionless flow reading and a fraction can share units.
Default to labeled connections when the study has typed destinations, and
leave unlabeled literals out of the initial selection. Allow explicit overrides.
A bounded search over simple paths can miss feasible systems. It does not
synthesize component equations or certify engineering suitability.

## Validation and review

Check an unwired two-stage path, shared inputs, exclusions, partial budgets,
independent optimization, agent discovery, approval and exact scenario replay.
Revisit traversal order if useful paths are regularly starved in larger
worksheets. Revisit component placement if preparing a catalog dominates
the work of evaluating alternatives.
