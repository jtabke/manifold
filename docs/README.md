# Manifold documentation

## Start with a heater

**Which part would you order?** [Compare three heater options](guides/heater-selection.md)
that all pass at nominal voltage. Open the [prepared worksheet](guides/heater-selection.manifold)
to test the extremes yourself.

[Run Manifold locally](../README.md#run-locally), then
[calculate heater power](guides/canvas.md#first-calculation-check-heater-power).
Use the same worksheet to [map the 24 W limit](guides/surface-study.md#try-it-keep-a-heater-under-24-w),
or [investigate a sample CSV](guides/csv-study.md) without building a model first.

## Explore the canvas

| Question | Guide |
| --- | --- |
| What changes when I adjust an input? | [Preview a value or keep an alternative](guides/canvas.md#adjust-a-value-or-explore-alternatives) and [trace a result](guides/canvas.md#trace-worksheet-values). |
| Which designs meet my requirements? | [Search a design space](guides/design-space.md), [compare candidates](guides/canvas.md#collect-and-compare-candidates) and [test sensitivity to input variation](guides/canvas.md#compare-robustness-under-input-variation). |
| How well does my model fit the data? | [Analyze a local CSV](guides/live-table.md#analyze-a-local-csv) and [fit a worksheet model](guides/live-table.md#fit-a-worksheet-model). |
| How do I explain the design? | [Draw a diagram](guides/canvas.md#drawing-and-diagrams), [build interactive controls](guides/instruments.md) or [compose a live view](guides/canvas.md#compose-a-live-view). |
| Can I reuse this work? | [Author reusable models](guides/canvas.md#author-reusable-models), [compare architectures](guides/canvas.md#compare-architectures) and [save or share a workspace](guides/canvas.md#save-open-and-share). |

## Tools, reference and development

| Task | Start here |
| --- | --- |
| Look up a canvas control | [Canvas guide](guides/canvas.md#find-a-workflow) and [keyboard shortcuts](guides/canvas.md#commands-and-keyboard-shortcuts). |
| Install CLI or MCP tools | [Agent tools installation](guides/agent-tools.md): tarball install, first file workflow, diagnostics and client setup. |
| Automate work with an agent | [Agent guide](guides/agents.md) and [bundled skill](../.agents/skills/manifold/SKILL.md): discover, inspect, edit, check, compute and hand back a candidate. |
| Connect an external agent to a live canvas | [MCP reference](reference/mcp.md): scoped access, focused reads, replay-safe editing, asynchronous jobs and native or JSON Canvas export. |
| Understand portable `.manifold` files | [File format reference](reference/manifold-format.md): envelopes, compatibility, assets, limits and trust boundaries. |
| Look up a CLI command | [CLI reference](reference/cli.md): flags, JSON contracts, statuses, exit codes and file safety. |
| Integrate the TypeScript API | [Headless and agent API reference](reference/headless-api.md): owners, transactions, execution and JSON helpers. |
| Contribute or run checks | [Contributing](../CONTRIBUTING.md) and [development guide](development/README.md). |
| Find code ownership | [Repository map](repository.md): packages, modules and tooling boundaries. |
| Understand or change the architecture | [Software design](design/README.md): implemented contracts, proposals and decision history. |

## Product direction

These pages explain intent and priorities, not a list of shipped features:

- [Vision](vision.md): mission and enduring principles.
- [Interaction design](interaction-design.md): intended experience and shared operations.
- [Product plan](product-plan.md): capability scope and priorities.
- [Roadmap](ecosystem-and-roadmap.md): remaining product validation and ecosystem work.

## Documentation boundaries

Guides explain tasks; reference defines exact public contracts; development documentation
explains contribution workflows; design views own architecture and invariants. Accepted
ADRs preserve rationale and superseded choices without overriding current reference.
Package READMEs remain entry points, with the reusable foundation's interface documented
in its [package guide](../packages/foundation/README.md).

Historical planning/evaluation notes and generated reports remain local-only. Public pages
must not depend on unpublished reports or stale migration narratives. Executable correctness
tests and fixtures remain part of the public source. See the
[documentation maintenance guidance](development/README.md#documentation-ownership).
