# 0058 Search across architectures

Status: Proposed

Date: 2026-12-15

## Context

Manual route comparisons evaluate systems that someone has already chosen.
A system search needs to vary connections and continuous parameters together
and preserve enough information to reproduce a chosen result. Adaptive
sampling may also favor a system simply because another system never tried
the same input combination.

## Decision

Treat a proposed change as a group of port connections. Generate unique
compatible unions in breadth-first order, beginning with the active system.
Validate complete proposals through the existing architecture command.
Report invalid attempts, affected drivers and incomplete coverage. The UI
uses a cancellable worker. Agents can submit the same explicit groups,
budgets and stress selection or use the same discovery routine.

Run the adaptive sampler separately on each system with the saved problem.
Keep feasible samples that meet the saved score limits. Compute a provisional
Pareto frontier over the local frontiers. Replay every distinct input vector
on that frontier across every successful system that has not yet evaluated
it. Recompute the local and combined frontiers with these extra points.
A dominated point cannot become nondominated by adding more observations.
Every surviving point therefore has its inputs tested on every successful
system. Equal scores can preserve distinct designs.

Save a chosen system through the scenario command with exact input values.
Recheck input precision, cases, optional stress settings and limits on the
staged graph before committing a single undoable change. No search index,
cache or worker state is part of the saved document.

## Alternatives and consequences

A shared grid gives aligned samples but grows exponentially with variable
count. Independent adaptive runs without replay give uneven coverage at the
most consequential points. Pairing adds work proportional to the number of
systems times the number of distinct provisional frontier inputs. A large
frontier or stress plan may make the extra checks expensive.

Discovery knows the worksheet graph and dimensions. It cannot infer every
physical dependency. A user can exclude unsuitable substitutions and group
required connections. Coverage is relative to those choices and the search
budgets. A frontier is evidence about evaluated designs only.

## Validation and review

Test insertion, substitutions, conflicts, cycles, repeated groups, score
limits, stress corners and exact scenario retention. Check that rerunning
the same inputs across all systems cannot dominate a reported winner.
Exercise discovery, rejection, review, saving, Undo and reload through
the browser and agent interfaces.
