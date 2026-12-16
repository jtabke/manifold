# 0062 Combined input changes

Status: Proposed

Date: 2026-12-15

## Context

A single input can improve a failing case while making another worse. An
optimized point can change every variable, obscuring which changes matter
relative to the current worksheet. Engineers need alternatives that meet
the same targets and explain the contribution of individual inputs.

## Decision

Use the active system's saved variables, including conditional ranges, with
optional locks. Test the actual worksheet as a baseline. Sample small sets
of changes alongside adaptive proposals over all unlocked variables. Try
removing and reducing changes while budget remains. Use the existing design
and stress evaluators, operating cases, saved goal limits and replayable
coordinates. Preserve all bounds, constraints and stress assumptions.

Keep one match per set of changed variables. Prefer fewer changed variables,
then smaller total absolute movement normalized by each range width.
For a missed search, compare sampled deficits using observed scales. These
scores only order suggestions. Feasibility always uses the original checks
and limits. Report unresolved samples separately.

For each change, record the issues after restoring the original value with
the other settings held fixed. A range violation blocks a reset immediately.
Distinguish untested resets from resets that still pass. Use the same
read-only search through the worker, live agent, headless API and CLI. Save
via the existing architecture command with empty routes, exact inputs and
the same stress flag. It verifies the result again before activation.

## Alternatives

A full grid grows exponentially and makes interactive use difficult.
Selecting just the highest-scoring design hides smaller feasible changes.
Single-variable sensitivity cannot identify a joint fix on its own.

## Consequences

This search gives sampled alternatives. It provides no guarantee of the
smallest set or global feasibility. Reset evidence is local to one point.
The ranking treats all spans equally. Physical cost, uncertainty outside
the study and empirical validity require engineering judgment.

## Validation and review

Exercise mixed endpoints, target error limits, multiple independent fixes,
locked and conditional variables, unresolved points, robust cases, cancellation,
agent approval, scenario replay and Undo. Revisit ranking if lower movement
regularly trades away too much margin on real studies.
