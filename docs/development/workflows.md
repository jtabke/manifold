# Development workflows

Start with the [development quickstart](README.md) for installation, live updates and
troubleshooting. This page covers check-runner behavior, specialist workflows, implementation
boundaries and optional diagnostics. Run commands from the repository root.

## Selecting and running checks

```sh
npm --prefix apps/canvas test -- --list
npm --prefix apps/canvas test -- --jobs 2
npm --prefix apps/canvas run test:all-browser -- --list
npm --prefix apps/canvas run test:all-browser -- --shard 1/4
```

Every requested filename must exist in the registry and match the selected mode. A mixed list
of valid and misspelled names fails before any test or server starts. Browser checks require
`--browser` (already supplied by `test:all-browser`); diagnostic checks additionally require
`--diagnostic`. Default browser selection excludes diagnostics. Registration checks detect
missing/duplicate entries, including browser checks with older non-browser filenames.

Local checks remain serial by default. `--jobs 1..4` enables bounded process-isolated local
workers with grouped output; browser and diagnostic checks stay serial. `--shard <index>/<total>`
partitions a full check selection across isolated runners (cannot be combined with explicit
filenames). `--retries 0..2` (default `0`) re-runs an isolated failing check and flags any
recovered pass as flaky in console output and GitHub Actions annotations. Builds are never
parallelized by this option. The runner reports per-file elapsed time. On failure it stops
queuing work, cancels active siblings and retains stdout/stderr logs in the reported temporary
directory; successful-run logs are removed. POSIX cancellation/timeout terminates the child
process group, including descendant CLI processes; Windows uses direct-child termination.
Default execution budgets are 60 seconds per local check (120 seconds for the multi-process
`check-agent-cli`, `check-design-space-cli` and `check-design-problem-cli` suites),
five minutes per browser check, and fifteen minutes for diagnostic workloads (`--diagnostic`
or `MANIFOLD_DIAGNOSTIC=1` for multi-scale heap/timing benchmarks). Regular `--browser` runs
reuse one runner-owned Playwright browser server (`MANIFOLD_BROWSER_WS_ENDPOINT`) with an
isolated `BrowserContext` per check; diagnostic workloads still launch fresh browser processes.
Set `MANIFOLD_CHECK_TIMEOUT_MS` to a positive integer to override the per-file budget for a
slower environment or investigation. An expired budget is a failed check, never a pass. SIGINT/SIGTERM also stop workers and owned servers.
An occupied default server port is rejected; an explicit `MANIFOLD_BASE_URL` is never killed.

Success screenshots and screenshot-only staging are disabled by default. Set
`MANIFOLD_TEST_EVIDENCE=1` to opt into them; existing failure captures remain unconditional.
These files are diagnostic evidence, not visual regression comparisons. Evidence-gating and
runner lifecycle/selection behavior have local mock/subprocess checks requiring no browser.

The agent checks cover JSON contracts, atomic edits and aliases, revision guards, diagnostics,
semantic differences and evidence, plus CLI subprocess exit/channel behavior, safe publication,
file changes, pending-job timeout/signals and retained failed receipts. Existing headless checks
cover canvas/API/native round trips, immutable snapshots, native admission, no implicit
network access, multi-output typed execution and unit derivation. Authoring checks exercise
single-step Undo/Redo, rollback even after caught edit failures, stale/reentrant calls,
async callbacks, expired editor handles and disposal:

```sh
npm --prefix apps/canvas test -- check-headless check-headless-discovery check-headless-authoring
```

The over-capacity legacy fixture now derives repeated scalar receipt metadata from one real
checked execution using public foundation document/receipt contracts, not private storage-record
layouts. `check-capacity-fixture` compares small generated cases with genuine repeated execution
and verifies decoding and retired identities. The full MAX/MAX+1 admission and unchanged rescue
checks remain in `check-canvas-capacity`; they are not duplicated in the fixture-equivalence test.

## Installed agent tooling

`packages/cli` builds the standalone distribution from the existing headless and live
MCP adapters. `npm run build:tools` creates ignored JavaScript/HTML outputs; `npm pack
--workspace @manifold/cli` rebuilds before packing. No registry publication is required.
The build rejects inclusion of the Pi assistant runtime. The canvas application is
not included. Shared tool descriptors live in `apps/assistant/src/canvas-tools.mjs`.

```sh
make check-tools
MANIFOLD_BROWSER_EXECUTABLE=/absolute/path/to/chromium node packages/cli/test/preview-browser.mjs
```

`check-tools` installs an actual tarball into an isolated temporary directory and exercises
CLI authoring, errors, diagnostics, absolute client configuration, real stdio MCP,
resource reads, explicit browser grants and read-only rejection. It needs npm access
or a populated cache for the package's `ws` dependency. The browser check uses the
actual MCP Apps bridge, verifies rendering and safe failure, and rejects unexpected
tool/network calls. `make verify` includes both. No external provider calls are made.

The manually dispatched **Release agent tools** workflow builds/tests and uploads a
tarball. Its optional publish input is false by default. Registry publication requires
explicit maintainer selection, the `npm` GitHub environment and npm trusted-publisher
configuration for `@manifold/cli`; the first publish may require separate registry setup.
Neither a push nor ordinary CI publishes a package or deploys a service.

## Live canvas assistant

The optional companion is the `apps/assistant` npm workspace. The normal Python canvas server
starts it lazily when the assistant opens. The first submitted request connects using detected
Pi defaults; the composer exposes searchable model/thinking selection and read-only or reviewed-edit
access. The gear reveals provider/credential settings and manual Connect. No separate launch
command is needed. Standalone `npm run assistant -- --provider PROVIDER --model MODEL`
remains an advanced/testing option; see the
[canvas assistant guide](../guides/canvas.md#ask-the-canvas-assistant-experimental) for connection,
privacy and approval behavior, and [ADR 0039](../design/decisions/0039-live-canvas-assistant.md)
for ownership and security boundaries. Login/configuration stays in Pi, not the canvas or native archive.

```sh
make check-assistant
npm --prefix apps/canvas test -- check-canvas-assistant
npm --prefix apps/canvas run build
npm --prefix apps/canvas run test:all-browser -- check-canvas-assistant-browser
npm --prefix apps/canvas run test:all-browser -- check-assistant-settings-browser
npm --prefix apps/canvas run test:all-browser -- check-assistant-rendering-browser
```

The companion checks create a restricted real SDK session without prompting a model. Transport
and browser checks use deterministic agent sessions with the real authenticated WebSocket bridge.
They cover inspected revisions, exact reviewed commands, approval/Undo, stale proposals, renderer
drafts, Stop, disconnect cleanup, in-canvas configuration/key clearing and normal saved continuity.
Python integration tests exercise the real managed Node process and assert startup/shutdown and
that a supplied test key never reaches Pi's auth file. Setup and connection do not prompt a model. No provider calls or credentials
are required; real-model quality and unfamiliar-user usability remain manual validation gaps.

Assistant settings are credential-free, per-request snapshots. The companion validates model
capabilities and acknowledges the exact model/thinking/access settings before inference; model
switches retain the same ephemeral SDK session. Read-only denies edit tools in the companion and
the live canvas owner, and revokes pending proposals. Choosing preferences makes no model call,
changes no Pi defaults, and writes no workspace state. The browser settings check covers these
boundaries, history continuity, capability-dependent thinking, keyboard/mobile controls and explicit
Apply/Undo through the real authenticated bridge with deterministic sessions.

`check-assistant-diagrams` validates bounded diagram source and rejected embedded content before
loading Mermaid. The rendering browser check exercises flowcharts, sequences, streaming replacement,
source/copy fallback and unchanged KaTeX/code responses. Adversarial configuration, encoded labels,
image/link forms and CSS resource syntax must neither execute scripts nor make external requests.
Both Mermaid's temporary render and final sanitized SVG display have network-denying policies;
the final frame enables no sandbox permissions. The pinned renderer is lazy-loaded only for diagrams.

## Agent-to-canvas browser handoff

`check-agent-handoff-browser` authors separate ready/computed spring candidates with the real
CLI, opens them through native file input, checks displayed source/units/results and the failed
constraint, edits worksheet displacement through the UI, exercises Undo/Redo, exports and
reopens in fresh browser contexts. Durable IndexedDB evidence, receipt identities and request
statuses must survive without executor requests; worksheet edits must not change the independent
model's evidence. Overlapping fixture model cards are moved using actual UI handles before editing.
This verifies interaction mechanics, not unfamiliar-engineer usability.

```sh
npm --prefix apps/canvas run build
npm --prefix apps/canvas run test:all-browser -- check-agent-handoff-browser
```

Browser selection is shared across all application and foundation browser checks:
Playwright-managed Chromium by default, or
`MANIFOLD_BROWSER_EXECUTABLE=/absolute/path/to/chromium` for an installed executable.
Both are supported configurations for the full verification gate.

## Skill acceptance scenarios

The [`manifold` skill](../../.agents/skills/manifold/SKILL.md) has a
[checked-in spring task and native baseline](../../apps/canvas/tests/fixtures/agent-spring/task.md).
`check-agent-skill` verifies portable metadata, runs the real CLI from outside the repository,
and independently checks numerical facts, preserved authored content, current computation
receipts and an honest structured report. Negative cases include incorrect units,
drafts/unresolved source, a loosened constraint, missing or stale evidence, misleading reports
and unrelated content changes. Generic stale-edit and rollback probes live in `check-agent-cli`
and `check-agent`, rather than repeating in every acceptance scenario. The three acceptance
scenarios share a small real-process JSON/channel assertion helper; their independent
engineering oracles and distinct negative candidates remain separate.

The [conduction task](../../apps/canvas/tests/fixtures/agent-conduction/task.md) adds a distinct
workflow: author a worksheet from a problem statement, retain an initial stage, then revise
one dimensional input. `check-agent-conduction` exercises compact discovery and scoped full
details through real CLI subprocesses. Its verifier checks the protected baseline, exact
revision scope (including protected revision headers and views), dimensions, expected arithmetic
and independent conductivity, area, temperature-difference and thickness counterfactuals.
Negative cases include nominal input references multiplied by zero and metadata-only tampering.
Numerical checks allow 1e-12 relative/absolute tolerance for floating-point rounding. No execution
job or receipt is required for worksheet-derived values.

The [recovery task](../../apps/canvas/tests/fixtures/agent-recovery/task.md) starts with wrong
worksheet units, an unresolved reference and a spring projection whose checked evidence is
not current. `check-agent-recovery` runs the real CLI through diagnosis, one guarded repair,
a separately saved pre-computation stage and explicit spring execution. It checks the residual
failed requirement, protected revisions/views and receipt-pinned history, all historical receipts
and their contexts, unrelated model evidence, honest statuses and structured handoff, plus
distinct negative candidates. It uses the native export policy for retained
revisions: superseded unpinned source heads may be omitted; session Undo is not file history. A passing verifier
does not establish that every claimed command was executed; cached requests can leave no new
saved evidence. Review command logs for that distinction.

`check-agent-compact` verifies opt-in compatibility, JSON-safe summaries, preserved
values/units/statuses, current/pending/failed evidence, diagnostics, focused region detail,
full provenance access and unchanged accepted state. Its bounded fixture-size check guards
against reintroducing receipt-key/provenance noise, not a general response-size guarantee.

To assess usability rather than only CLI correctness, explicitly load the skill in a fresh
agent context, provide the task and a private output directory, and run afterward:

```sh
node apps/canvas/tools/verify-agent-spring.mjs /absolute/path/candidate.manifold /absolute/path/report.json
node apps/canvas/tools/verify-agent-conduction.mjs /absolute/path/initial.manifold /absolute/path/final.manifold /absolute/path/report.json
node apps/canvas/tools/verify-agent-recovery.mjs /absolute/path/repaired.manifold /absolute/path/candidate.manifold /absolute/path/report.json
```

All three verifiers admit/reopen candidates through the existing canvas owner and compare them
to the baseline with independent expected arithmetic. None writes submitted files or
starts execution jobs; the conduction verifier also revises an isolated in-memory copy to
check how the formula responds to other inputs. These checks cannot
prove which commands an agent ran, inspect arbitrary prose for honesty, or certify physical
validity. Review the transcript/summary as well. Keep transcripts, reports and candidates in
temporary/ignored evidence locations. Paid agent runs are manual, not part of `make check`.

## Implementation boundaries

Features submit typed requests through `apps/canvas/src/regions/commands.ts`. Accepted domain
checks run inside the shared owner through `app/canvasDocument.ts`. `canvasWorkspace` in
`workspaceFiles.ts` coordinates Save/Open/New/Export through that owner and the incremental
store. UI code owns unaccepted buffers; it downloads or navigates only after successful
operations. Do not add accepted state, history or persistence inside a component.

Computations belong to `session.computations`. A renderer reads/subscribes through the service
and requests `run()` explicitly; mounting does not create another executor or cache.
`createArtifactComputations` observes core receipts and owns demand/cancellation intent.
A trusted host installs an `ArtifactExecutor` at session construction; `samplingExecution.ts`
adapts captured inputs and stages verified code bytes for the shared checked-admission path.
`artifactRuntime.ts` contains React bindings, not another result store.

Sampling recipes retain declared input references, frozen context and exact source pins;
parameter edits change the selected execution key, while unrelated notes/layout do not.
The installed typed method validates returned output before publication. See
[ADR 0027](../design/decisions/0027-normalized-sampling-plans.md),
[ADR 0028](../design/decisions/0028-shared-typed-execution-evidence.md) and
[ADR 0029](../design/decisions/0029-canvas-sampler-on-shared-evidence.md) for rationale.
The [computation contracts](../../apps/canvas/tests/check-artifact-computations.mjs)
exercise injection, source invalidation, multiple readers, recovery and resource failures.

Worksheet projection, semantic identity and sampled curves share prepared expressions and
the dimensional evaluator. Successful edits reuse unaffected values; ambiguity, errors and
order changes may require full evaluation. These read-only derivations own no document
changes, history, execution currency or persistence. See
[ADR 0037](../design/decisions/0037-bounded-incremental-worksheet-derivation.md).

## Optional diagnostics

These reproduce bounded measurements, not latency, heap, usability or engineering-validity
guarantees. Generated reports stay local/CI-ephemeral under ignored `evidence/` paths and are
not prerequisites for ordinary checks. Read each tool's source for its workload and output.

| Command from repository root | Diagnostic scope |
| --- | --- |
| `make measure-artifact-computations` | 1/8/16-request computation-service demand and observation. |
| `node apps/canvas/tools/measure-canvas-document.mjs` | 10/100/256 regions, Keep/Undo, views and checked results; `--digest` checks tested source identity. Excludes rendering and browser storage. |
| `node apps/canvas/tools/measure-canvas-storage.mjs` | Save planning, hashing and memory-backend writes with a 960 KB CSV; not IndexedDB latency. |
| `node apps/canvas/tools/measure-canvas-retention.mjs` | Protected history/result cleanup, Save and serialized storage reduction. |
| `node apps/canvas/tools/measure-result-snapshots.mjs` | 201-point updates and native source deduplication with a 940 KB CSV. |
| `node apps/canvas/tools/measure-calculation-history.mjs` | Recent-cache growth over 1,000 edits and ordinary edits with kept content. |
| `make measure-foundation-models` | Independent model source/storage costs. |
| `make measure-sampling-plans` | 10/100/256-region closure and Save costs. |
| `make measure-canvas-capacity` | Native/local sizes, UTF-8/JSON expansion, fresh-process handoff, recovery and refusal. |
| `make measure-canvas-scene` | 1/8/24 tools and 12 named layouts over source-backed checked work. |
| `make measure-authored-models` | Authored scalar model workload. |
| `make measure-model-analyses` | Model-backed analysis workload. |
| `make measure-worksheet-evaluation` | 64/256-row sparse, chain and fan-out derivation and cache limits. |

The worksheet evaluator diagnostic runs on a clean checkout without historical reports and
creates its ignored output directory:

```sh
node apps/canvas/tools/measure-worksheet-evaluation.mjs
# Optional destination and explicit historical source metadata:
node apps/canvas/tools/measure-worksheet-evaluation.mjs --output /tmp/worksheet/profile.json
node apps/canvas/tools/measure-worksheet-evaluation.mjs --baseline /absolute/path/baseline.json
```

Its default report is `evidence/current/canvas/worksheet-evaluation-results.json`. An explicit
baseline must exist and declare `sourceDigest`; it adds source metadata only, not a speedup
comparison. With no `--baseline`, no historical file is read and no baseline identity is claimed.
`check-worksheet-diagnostics` verifies this in a temporary working/output directory while rejecting
all attempts to read ignored reports, including on machines that retain local history.

The default `check-canvas-interaction-browser` enforces deterministic interaction work budgets
on a mixed 256-row worksheet and 100-drawing document: steady marquee movement and ordinary
panning must neither render the scene nor measure its objects; steady object dragging and zoom
must not render the application scene. Unchanged in-band zoom must not remeasure HTML hosts on
settle, and link hover reads only its target frame. Typing/caret/reference-menu feedback stays local.
`check-connection-gestures-browser` also checks one target lookup per link or dataset preview frame
and a fresh hit test at release. Mixed
SVG/worksheet movement preserves live connector endpoints without rebuilding unrelated marks.
Closed region disclosures mount no command controls. Native viewport culling retains offscreen
DOM/geometry and reveals the same mathematical subtree. Same-task move/release with distinct final
coordinates, cancellation, anchored zoom, single-step Undo and unchanged authored bytes are checked
too. A controlled-clock reload separately checks navigation-memory debouncing across camera
snapshot/detail changes and one latest-camera exit flush. `check-canvas-navigation-browser` covers
constant-distance touch rotation and middle-pan/zoom overlap as well as pinch anchoring.
`data-canvas-renders` and `data-drawing-renders` expose render diagnostics alongside mathematical
render counts. These are work/correctness gates, not a hardware-independent FPS promise or a
capacity increase.

```sh
npm run build
npm run test:browser -- check-canvas-interaction-browser check-canvas-navigation-browser
# Optional larger mixed workloads, after the same build (1,000 or 1,999 drawings):
MANIFOLD_INTERACTION_DRAWINGS=1999 npm run test:browser -- check-canvas-interaction-browser
```

The mixed check writes ignored `evidence/current/canvas/interaction-<drawing-count>-results.json`
with source/environment metadata, deterministic work counts and raw timing observations plus
median/p95/max. Page-side timestamps cover pointer-down to owned-capture feedback, movement to
preview DOM/rendering opportunity, input to settled character/caret, release to settled layout,
and edit to accepted DOM/rendering opportunity/`Saved in this browser`. A subsequent IndexedDB read
checks the saved edit. The first observations are retained as cold samples; these are small bounded
observations, not a statistical latency guarantee. Timing uses the real clock/RAF before the
separate fake-clock reload used for debounce assertions. Mutation observation and two RAF callbacks
establish DOM availability and a rendering opportunity, not compositor paint or physical input
latency. No historical baseline, speedup or off-thread execution claim is inferred.

For the worksheet browser rendering and interaction observations, build once and run:

```sh
npm run build
npm run test:browser -- check-incremental-worksheet-browser
```

`evidence/current/canvas/worksheet-rendering-results.json` retains the existing mathematical-subtree
reuse counts, correctness and reload checks. At both 64 and 256 rows, interaction timing uses five
warmups and 30 measured sparse edits, then five warmups and 30 Vary slider updates. The timing
probes programmatically dispatch DOM input and Escape events through the actual application
handlers; the earlier correctness actions still use trusted Playwright interactions.
Page-side `performance.now()` records each input/commit, a `MutationObserver` observes the expected
dependent result, and two subsequent `requestAnimationFrame` callbacks mark an intervening
rendering opportunity. This measures DOM/result availability and RAF opportunities, not compositor
paint or physical input latency. `check-incremental-worksheet` separately counts solves for five
unchanged live sweeps across unrelated renders. The exploration and response browser checks send
bursts of pointer samples to verify frame coalescing, exact release, and cancellation without a save.

Each timing field includes raw samples, median, nearest-rank p95 and maximum in milliseconds.
Edit `inputToResultOpportunityMs` includes the deliberate two-RAF controlled-draft settling step;
`draftSettlingMs` reports it and `commitToResultOpportunityMs` starts at Escape after that step.
The corresponding `*ResultDomMs` fields end when the expected result appears in the DOM. Vary
uses its input event as the commit timestamp. Browser storage remains enabled, but durable
reads and reload checks sit outside these windows; autosave contention can still affect timings.
These observations are device-specific diagnostics with finite/nonnegative validation and result
correctness checks, without a latency acceptance threshold or a document-capacity increase.

The default `check-drawing-scene-browser` retains one correctness-only 100-mark native
Open, whole-scene resize/Undo, view-only translation and durable reload, without measurement
loops. `check-drawing` compares display-only resize geometry to the exact drawing edit and checks
that ink bounds reuse authored extrema. Existing drawing tests retain gesture, limit, regularization
and safety coverage; deterministic structural/render-count gates remain in the correctness suite.

For the opt-in large drawing workload, including 2,000 marks and an 8,192-point stroke:

```sh
make measure-drawing-browser
# Or, after building:
npm --prefix apps/canvas run test:all-browser -- --diagnostic check-drawing-performance-browser
```

Its report, `evidence/current/canvas/drawing-browser-results.json`, separates preview geometry,
owner publication, browser rendering opportunities, durable saving and JavaScript heap.
Timings depend on the device. Rendering-opportunity and automation timings are not physical
input-latency guarantees.

## Documentation ownership

- [User guides](../README.md): task-oriented instructions for canvas users and agents.
- [Reference](../reference/cli.md): exact public API/CLI contracts and limits.
- [Design](../design/README.md): current ownership/invariants, explicitly labelled proposals,
  and decision rationale. ADRs retain history; guides should not narrate migrations.
- Package READMEs: short package-specific entry points, with foundation's own public interface
  documented in its package. `AGENTS.md` is reserved for coding-agent repository instructions,
  not product usage documentation.

Update the owning page rather than copying a contract into several guides. Run
`make check-docs-worktree` after moves or link changes; it includes nonignored untracked docs.
Dependencies retain their own licenses; font and icon notices ship in their npm packages.
