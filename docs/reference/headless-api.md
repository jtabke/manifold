# Headless and agent API reference

For task-oriented automation, start with the [agent guide](../guides/agents.md).
For the file-based executable, see the [CLI reference](cli.md).

The `manifold-canvas/headless` workspace entry point hosts real canvas documents without
React, the DOM, IndexedDB, a server, or browser automation. It reuses the canvas's schemas,
methods, admission limits, native file verification/migration, and operation owner.
This is an initial repository-local TypeScript API, not a published stable SDK.
Requires Node 22.18+ (native TypeScript stripping), or a compatible TypeScript toolchain.

## Open, inspect, edit and export

```ts
import { readFile, writeFile } from "node:fs/promises";
import { openHeadlessWorkspace } from "manifold-canvas/headless";

const workspace = await openHeadlessWorkspace(await readFile("input.json", "utf8"));
try {
  // Find a model with a length input; use discovered IDs rather than storage schemas.
  const model = workspace.models().find(
    (model) => model.inputs.some((input) => input.unit === "mm"),
  );
  const input = model?.inputs.find((input) => input.unit === "mm");
  if (!model || !input) throw Error("No model with an input in mm");

  workspace.setModelInput(model.id, input.id, 3, model.documentId);
  await writeFile("edited.json", workspace.export(), { flag: "wx" });
} finally {
  workspace.dispose();
}
```

Import the package subpath rather than application internals. In this npm workspace the
package is already linked; another workspace consumer should declare `manifold-canvas`
as a dependency. File paths, overwrite policy, and durable storage belong to the caller.
Open returns a new independent workspace; it never replaces another workspace or connects
to an open browser tab. Export returns the same native archive format used by the canvas.

## API surface

| Operation | Behavior |
| --- | --- |
| `createHeadlessWorkspace(options?)` | Create an empty canvas workspace. |
| `openHeadlessWorkspace(text, options?)` | Verify/migrate/admit a native archive and return a new owner. Never execute on Open. |
| `read()` | Read the immutable accepted foundation document. `id` identifies its current authored root; `document` is its stable document identity. |
| `items()` | List current items with their current revision (not all historical revisions). |
| `worksheet()` | Inspect effective worksheet text, classification, quantities, diagnostics, constraints and positions in the active worksheet context. |
| `createEquation(text, expectedDocumentId, at?)` / `updateEquation(region, text, expectedDocumentId)` | Create/update mathematical worksheet source, including retained drafts. |
| `enableScientificMath(region, expectedDocumentId)` | Explicit, undoable v2 opt-in; never downgrade v3. |
| `enableScientificMathV3(region, expectedDocumentId)` | Explicit, undoable v3 opt-in; reserved-name collisions remain diagnostics. |
| `createNote(text, expectedDocumentId, at?)` / `updateNote(region, text, expectedDocumentId)` | Create/update plain worksheet prose without silently interpreting it as mathematics. |
| `transaction(expectedDocumentId, edits => value)` | Compose synchronous high-level worksheet/model edits into one publication and one Undo. Return the callback's value after successful publication. |
| `designs()` | Inspect plot sources, saved study settings and scenario assignments without evaluating grids. |
| `saveEngineeringProblem(settings, expectedDocumentId)` | Create a named problem with `name`, `space` and optional `limits` and `stress`. Include `id` to replace settings. Omitting either optional field clears it. Returns the problem ID. |
| `removeEngineeringProblem(id, expectedDocumentId)` | Remove a problem and its saved investigations. |
| `keepProblemDesign(problem, inputs, name, expectedDocumentId, stress?)` | Recheck an exact candidate across all cases and save it as a scenario. Pass `true` to recheck the saved stress plan too. Supply one base-unit value per variable ID. Returns the scenario ID. |
| `keepProblemPoint(problem, index, name, expectedDocumentId)` | Recheck and keep a feasible grid point as a scenario. |
| `designSpace(target?, offset?, limit?, preview?)` | Discover problems and worksheet options. Use `{ problem: id }` for saved filters, case, current worksheet baseline and grid status under `explorer`. A plot ID requests suggestions and its current saved grid results. Pass a `DesignQuery` to preview a grid point, case or adaptive search without editing. |
| `createPlot(output, input, expectedDocumentId, extraOutputs?, at?)` | Create a worksheet response plot and return its ID. |
| `setDesignSpace(plot, space, expectedDocumentId)` | Save a validated `DesignSpace`, or pass null to remove just the search. |
| `pinDesignSpace(plot, expectedDocumentId, readings?, at?)` | Create a plot-backed design space panel and optional linked worksheet readings. Returns its region ID. |
| `branchSearch(request, expectedDocumentId)` | Place a separate [search branch](mcp.md#canvas-search-panels) and return its live view region ID. `SearchBranch` takes `id`, `panel`, `name` and optional `live`, `space`, `limits`, `stress`. |
| `createLiveView(view, expectedDocumentId, at?, scope?)` | Create a `LiveView` and return the region ID. Optional `scope` is a worksheet model ID. |
| `setLiveView(id, view, expectedDocumentId, preserveSelection?)` | Replace a live view using its region ID. Pass `true` and omit `view.selection` to retain selected rows. |
| `keepDesignPoint(plot, index, name, expectedDocumentId)` | Check a grid index, save its variable assignments in a named scenario and return the scenario ID. |
| `models()` | Discover all current scalar model instances with public input/output metadata and computation requests. |
| `worksheetComponents()` | Discover `documentId`, reusable `items` with revisions and compatible binding choices, `unavailable` reasons, and `placed` worksheet models with origin records. |
| `architecture(query)` | Read `documentId`, `active` and model connection options for `{problem}`. Include `understanding` for dependency tracing or an input probe, `combinations` for coordinated variable changes, `routes` or `scenario` for a comparison, `synthesis` to generate systems or `search` to optimize them without editing. |
| `setSystemGraph(problem, spec, expectedDocumentId)` | Replace the saved problem’s port types, model relationships and conditional inputs. Returns the problem ID. |
| `saveArchitecture(request, expectedDocumentId)` | Save and activate a named scenario with `{problem,name,routes,inputs?,stress?}`. Returns the new scenario ID. |
| `selectScenario(scenario, expectedDocumentId)` | Activate an existing scenario by ID, including `original`. |
| `insertWorksheetComponent(request, expectedDocumentId)` | Place an editable folded worksheet snapshot. Returns `id`, `instance`, `inputs`, `outputs` and an `upstream` array of included placements. Both port maps contain worksheet region IDs keyed by port ID. |
| `describeModel(item)` | Describe one model, including units, defaults, bindings, projections, edit bounds, output references, and result status. |
| `inspectModel(item)` | Read the lower-level scalar model instance, its definition, bindings, and selected revisions. |
| `reference(item, selector?)` | Build a follow reference in this document; defaults to the whole item. |
| `project(reference, context?)` | Derive a projection through installed schemas, without scheduling an execution or publishing state. |
| `result(reference, scope?)` | Inspect retained checked evidence and currency; never execute. |
| `apply(commands, expectedDocumentId)` | Apply one validated atomic foundation command batch. |
| `createModel(family, expectedDocumentId)` | Insert an installed model family (`spring` or `scale`) with a default canvas view; return its instance ID. |
| `createReusableModel(name, source, at, expectedDocumentId)` | Compile a new `ModelSource`, publish its definition and place a pinned instance in one transaction. Returns the instance ID. Inspect `describeModel(id).source` for its original rows and port IDs. |
| `setModelInput(item, port, value, expectedDocumentId)` | Set a scalar input through the existing domain command; use the port's declared unit. |
| `compute(reference, scope?)` | Explicitly schedule execution; return `{ id, completion, cancel }`. Await `completion` and inspect its status and receipt. |
| `undo(expectedDocumentId)` / `redo(expectedDocumentId)` | Use the shared owner's session history. No-op if that direction has no history. |
| `export()` | Return a coherent native archive string including retained evidence/resources. Session Undo history is not file history. |
| `exportJsonCanvas()` | Return `{ text, filename, byteLength, nodeCount, omittedRegionCount }` for a JSON Canvas 1.0 `.canvas` map. Only top-level, accepted worksheet text is projected; layouts are approximate. Omitted regions are counted separately from other objects, which are not exported. Read-only, 2 MiB limit, no filesystem access. Not a native backup. |
| `dispose()` | Cancel owned work and release the host. Idempotent; other operations reject afterward. |

`Command`, `Document`, `Json`, `Reference`, `Scope`, `ModelFamily`, `ModelDescription`, `ModelSource`,
`HeadlessErrorCode`, `HeadlessOptions`, `HeadlessWorkspace`, `HeadlessEdits`, `WorksheetPosition`, `WorksheetComponentRequest`,
`DesignSpace`, `DesignQuery`, `DesignPreview`, `AdaptivePreview`, `EngineeringProblem`, `EngineeringProblemSettings` and `WorksheetSnapshot` types are exported by the entry point. Advanced callers can use
`@manifold/foundation` for selectors, reference contracts, and immutable collection helpers.
For example, `workspace.reference(instanceId, modelPort("force"))` projects a public model
port, where `modelPort` is imported from `@manifold/foundation`.

Mutations require the `read().id` that the caller inspected. A stale or missing ID rejects
before publication; invalid commands and model inputs also preserve accepted state.
This is a guard for one in-process owner, not cross-process file locking. Calls throw on
validation/lifecycle errors. Projection/result availability and execution completion use
the foundation's structured status results, so completion does not by itself mean success.
Read snapshots remain immutable and usable after later edits.

## Worksheet authoring and transactions

```ts
const ids = workspace.transaction(workspace.read().id, edits => {
  const model = edits.createModel("spring");
  edits.setModelInput(model, "displacement", 3);
  const displacement = edits.createEquation("x := 2 mm", { x: 100, y: 200 });
  edits.createEquation("k := 10 N/mm");
  const force = edits.createEquation("F = k*x");
  const note = edits.createNote("Assume a linear spring");
  return { model, displacement, force, note };
});

console.log(workspace.worksheet().regions.find(region => region.id === ids.force));
// The derived quantity is 20 N; no asynchronous execution job was started.
workspace.undo(workspace.read().id); // All four worksheet regions and the model disappear together.
workspace.redo(workspace.read().id);
```

Standalone worksheet create/update calls also publish once and have one Undo step.
Returned region IDs are the IDs accepted by `updateEquation`/`updateNote`; obtain them
from `worksheet()`, not by guessing how foundation item IDs encode worksheet regions.
Optional creation positions use finite canvas coordinates; otherwise normal canvas flow applies.
The existing domain write path preserves dependencies and handles equation renames as in the UI.

`worksheet()` is a read-only derived snapshot, not a second accepted state or an execution
receipt. Each region has effective text, `kind` (`note`, `quantity`, `equation`, `constraint`,
or `draft`), position, name, quantity, diagnostic, constraint result, and an `editable` flag.
Quantities are the worksheet solver's base-unit values with a dimension vector, a derived unit
label, and optional absolute-temperature marker; they are not necessarily the literal authored
unit. For example, `x := 2 mm` projects as `0.002 m`. A diagnostic or unresolved value yields
`quantity: null`, never a fabricated zero. Snapshots include the active context and document ID.

Equation commands require mathematical source but allow incomplete syntax and unresolved or
incompatible expressions to remain visible with diagnostics, matching canvas draft behavior.
They accept assigned quantities, expressions and constraints, not just equality relations.
Note commands reject text the canvas would interpret as mathematics; use an equation for that
source. Both reject empty text and text over 5,000 characters. Updates target plain textual
regions, not dataset/source-backed or external-reference records. An explicit update can
convert a plain region between prose and mathematics; it does not create a new record type.

New equations use mathematics v3. Updates and imports preserve each region's version;
`worksheet()` exposes `mathVersion` (1, 2 or 3). The agent/CLI/MCP edit schema exposes
the same distinct `enableScientificMath` and `enableScientificMathV3` operations.

The transaction callback receives `createEquation`, `updateEquation`, `createNote`,
`updateNote`, `enableScientificMath`, `enableScientificMathV3`, `createModel`, `createReusableModel`, `setModelInput`, `insertWorksheetComponent`,
`setSystemGraph`, `saveArchitecture`, `selectScenario`, `createPlot`, `saveEngineeringProblem`, `removeEngineeringProblem`, `keepProblemDesign`, `keepProblemPoint`,
`saveDiscovery`, `removeDiscovery`, `branchSearch`, `createLiveView`, `setLiveView`,
`setDesignSpace`, `pinDesignSpace` and `keepDesignPoint`. They use the staged document and need no
individual document IDs. Do not call the live workspace, perform I/O, or start execution
inside the callback. Calls to the live workspace (including nested transactions/disposal)
are rejected. Returned promises/thenables are rejected as `INVALID_INPUT`; scoped editor
methods reject after the callback exits, so an async continuation cannot publish through it.
This cannot undo arbitrary external effects performed by user callback code.

For `edits.createReusableModel(name, source, at)` follow the
[model authoring contract](cli.md#author-a-reusable-model).
Inspect the accepted instance revision with `worksheetComponents()`.
For `edits.insertWorksheetComponent(request)` use a `WorksheetComponentRequest`
with `instance`, `revision`, `prefix` and optional `bindings` and `at`.
See [component placement](cli.md#reuse-a-model-in-a-worksheet) for the binding
and snapshot semantics. In TypeScript pass the actual IDs returned by earlier
edits, such as `support.outputs.force`, directly to later operations.

Inspect `workspace.architecture({problem}).options.system` for the
[system graph](cli.md#define-a-system-graph). The exported `SystemGraph`
includes `spec`, models, edges and issues. Pass the complete `SystemSpec`
to `edits.setSystemGraph(problem, spec)` in a transaction. Three empty arrays
clear the rules. For architecture search, `run.variables` lists each system's
input IDs. Paired checks use systems with matching variable sets.

Call `workspace.architecture({problem, understanding: true})` to
[trace worksheet dependencies](cli.md#trace-worksheet-dependencies).
The result's `understanding` contains nodes, groups, selectors and the case
baseline. For a node with an axis, pass `understanding: {input, value}`
instead to compare `probe.after` and `probe.selectors` for one input in
base units. Check each changed node's `preview` for its nominal reading.
These are independent reads. The entry point exports
`SystemUnderstandingRequest`, `SystemUnderstanding` and `SystemNode`.

To [find combinations of input changes](cli.md#find-combinations-of-input-changes),
read `workspace.architecture({problem, combinations: true}).combinations`
for variable IDs, bounds and search capacities. Supply a `CombinationPlan`
in place of `true` to get a `CombinationResult`. Review `baselineIssues` and
the full `alternatives` array. Keep a matching `Combination` through
`workspace.saveArchitecture({problem, name, routes: [], inputs: row.point.inputs, stress}, expectedDocumentId)`
using the same stress setting. The entry point also exports `CombinationOptions`.

Use `architecture({problem})` to discover candidate sources and substitutions
before a transaction. The exported `ArchitectureQuery` also accepts either
`routes: ArchitectureRoute[]` or `scenario: string` for a read-only
[architecture comparison](cli.md#compare-architectures). Add `index` to
read the paired results for a zero-based grid point. Pass the reviewed
`ArchitectureRequest` to `edits.saveArchitecture(request)`. Restore the prior
scenario with `edits.selectScenario(previousId)` if the new design should
remain inactive.

To [generate systems](cli.md#generate-systems), inspect `options.synthesis`
for targets and components. Call
`workspace.architecture({problem, synthesis: {budget: 256}})` and review
`synthesis.candidates`, `rejected` and `truncated`. The headless entry point
exports `SynthesisOptions`, `SynthesisPlan`, `SynthesisCandidate` and
`SynthesisResult`. To test feasibility, pass the reviewed candidates as
`moves` with only `name` and `routes` and set `independent: true` in a search.

To [search architectures](cli.md#search-architectures), call
`workspace.architecture({problem, search: {budget, maxArchitectures}})`.
The exported `ArchitectureSearch` accepts optional `stress`, `moves` and
`independent`. Set `independent` to true to skip combinations of moves.
Read `search.runs` and `search.frontier`. For a reviewed frontier row, use
`search.runs[row.run].routes`, `row.point.inputs` and the same stress flag
in the request to `saveArchitecture`. Empty routes keep exact input values
in a new scenario on the active architecture.

A thrown callback or any rejected scoped edit aborts the whole transaction, **even if the
callback catches the edit error**. There is no partial commit, savepoint, or intermediate
accepted root. An empty transaction is not an Undo checkpoint. Results/IDs are usable only
after successful return. The initial document ID guard rejects stale work before the callback.

The [Design Space file example](cli.md#design-space) describes the same search settings,
base-unit conventions, named cases, paging and scenario rules. Within a transaction use
the string IDs returned by the scoped edits. For a search already saved on a plot,
inspect the best point before keeping it in one undoable step.
For multiple goals inspect `results.frontier` and `results.caseFrontiers`.
Use `results.comparison` with `space.reference` and `space.selected` for
signed A/B changes. Read `results.selection` for brushed `space.selection`
indices and `results.diagnosis` for sampled conflicts and alternatives.
Save chart and case focus with `space.focus`. Use `view: "linked"` on
multi-goal searches to pair the map and trade-off plot. Set `focus.check`
to a selected requirement ID for its signed margins on the map.
For a read-only probe use
`workspace.designSpace(plotId, 0, 25, { index: 4, caseIndex: 0 })`.
Both preview fields are optional. Omit them for the held point and saved
case scope, or use `caseIndex: "all"` to inspect all cases. Read
`results.probe` for scoped counts and `vsHeld` changes. The
[file contract](cli.md#design-space) defines the shared fields.
Use `results.uncertainty`
for nominal draws at the selected point. Copy
`variables`, `selected` and any remapped `reference` and `selection` from a non-null `results.refinements.adaptive`
or `results.refinements.local` into the existing space and submit it with
`setDesignSpace`. Reinspect the new point indices before keeping a design.

```ts
const search = workspace.designSpace(plotId);
const point = search.results?.best;
if (point) {
  workspace.keepDesignPoint(plotId, point.index, "Reviewed candidate", search.documentId);
}
```

Use `workspace.saveDiscovery({problem, name, live}, expectedDocumentId)`
to remember a request on a saved problem. Include the discovery `id`
to update it. To restore a branch supply `view` using the exported
`DiscoveryView` type. Omitting it on replacement clears the saved view.
Inspect `workspace.designSpace().problems[].discoveries`
for each [saved request and its status](mcp.md#saved-discoveries).
Use `workspace.removeDiscovery(problem, id, expectedDocumentId)` to
remove it. Transaction editors expose the same methods without the
document argument.

To place a [search on the canvas](mcp.md#canvas-search-panels), add a
`LivePanel` with `{id, kind: "search", source: problemId, entry: discoveryId}`
to a `LiveView`. Pass the ID returned by `edits.saveDiscovery` as `entry`
in the same transaction, or omit it to follow worksheet values. Read
`workspace.worksheet().liveViews` for full configurations when present.
`workspace.designSpace().designViews` lists views containing search or
design space panels without running a search.

For a live design trial, pass `{ live: true }` as the fourth argument to
`workspace.designSpace({ problem: id }, 0, 25, preview)` to discover
`explorer.liveRequest`. Edit the returned request in a copy and pass
`{ live: request }` using the exported `LiveRequest` type. Inspect
`explorer.live.point` and `explorer.live.match`. See
[trial settings and replay](cli.md#probe-a-live-design).

To start from a worksheet input, equation, response plot or worksheet model,
use `workspace.designSpace({ source: id }, 0, 25, { live: true })`.
Read `explorer.inferredProblem.space` and `explorer.liveRequest`, then use
the same target with `{ live: request }`. The exported `DesignTarget` type
accepts optional `sourceOptions` of type `LiveSourceOptions` alongside
`source`. Use `fixed` to replace the inferred constant IDs (`[]` releases
them) or to add constants to an authored plot study. Use `ranges` for
remaining variables and `modes` for goal directions. Apply the same options
to both calls. Persist the result with an
[atomic edit batch](mcp.md#live-design-trials) that saves the problem before
referring to its alias.

For either live target, pass `{ live: request, discovery: true }` to
receive `explorer.discovery` alongside the solved point. The exported
`LiveDiscovery` type describes [the scan evidence](mcp.md#discover-improvements-and-risks).
Source queries also include `explorer.relatedStudies`. When an evaluated
point fits the top matching saved study, use `explorer.relatedPreview`
to replay the same coordinates under its saved limits and stress plan.

```ts
const plan = explorer.relatedPreview;
if (plan?.live) {
  const checked = workspace.designSpace({ problem: plan.problem }, 0, 25, {
    live: plan.live,
  });
}
```

For an adaptive search, pass `{ adaptive: { budget: 128 }, caseIndex: "all" }`
as the fourth argument to `workspace.designSpace({ problem: id }, 0, 25, preview)`.
The optional `caseIndex` defaults to the saved scope. Put optional `selected`,
`reference` and `selection` sample indices inside `adaptive`. The separate
grid preview field `index` is invalid here. Adaptive previews return
`results: null`. Inspect `explorer.adaptive`, `explorer.samples` and
`explorer.selected` for search costs, sampled inputs and case details.
Keep a reviewed candidate with `workspace.keepProblemDesign(id, inputs, name, documentId)`
using its exact `inputs` and the returned document ID.

For a stress preview, set `adaptive.stress` in the `AdaptiveQuery` to a
`DesignStress` object or use `true` for the problem's saved plan. Omit it
for ordinary case evaluations. Check `workspace.designSpace().problems` for
`adaptiveMaximum` and, with a saved plan, `stressMaximum`. Review
`explorer.adaptive.stress` and `explorer.selected.stress`. Use
`explorer.selected.witnesses` for the applied input offsets. Inspect
`explorer.selected.neighbors` for sampled single-input changes that switch
whether the candidate meets the current checks and limits. To keep with
the same checks, save that plan on the problem first and call
`workspace.keepProblemDesign(id, inputs, name, documentId, true)`.
Inside a transaction use `edits.keepProblemDesign(id, inputs, name, true)`.
The [file contract](cli.md#design-space) describes deviations, units and budgets.

When no sampled design meets all checks and goal limits across every case,
set `adaptive.improvements` to `true` or an `ImprovementOptions` object.
The optional `expansion` is a nonnegative fraction of each variable span
(default 0.1). Optional `inputs` restricts the search to distinct variable
or active deviation IDs. Use `expansion: 0` with stress to test only narrower
deviations. Check `explorer.improvements.partial` for incomplete screening.
See the [row fields and units](cli.md#test-changes-to-an-adaptive-search).

The headless entry point exports `applyDesignChange`, `DesignChange` and
`ImprovementRow`. To prepare revised settings for review, pass a successful
row and the original space and active plan. This leaves the workspace unchanged.

```ts
import { applyDesignChange } from "manifold-canvas/headless";

const { space, stress } = applyDesignChange(
  explorer.problem.space,
  explorer.adaptive.stress,
  row,
);
const settings = { name: "Revised study", space, stress, limits: explorer.limits };
```

After review, create a new problem with these settings. Use the exact
`row.witness.inputs` and recheck the saved stress plan, when present, in
the same transaction. A fresh search may follow different sample indices.

## Discovery and errors

`models()` and `describeModel(item)` return immutable snapshots for the current baseline.
Each description includes `documentId` for guarded editing, model/definition revision IDs,
public inputs and outputs, and direct follow-bound scalar/general model-output requests.
They cover both built-in and authored models, including multiple outputs with different units;
analysis/sweep requests are not part of this initial discovery interface.

Inputs expose the declared unit, default value (`null` if absent), explicit binding (`null`
when the default is used), and the effective projection. `numericEdit` describes the API's
finite ±1e12 literal-edit limit, **not engineering safety or physical validity constraints**.
Outputs expose their ready-to-use reference and projection; their unit is `null` when no
resolved scalar projection is available. Inspect projection statuses rather than treating
missing data as zero. Discovery derives projections but never schedules computation.

Requests include their reference, exposed output IDs, and the foundation's result status:
`ready` means there is no matching checked receipt and execution may be requested; `current`
means a matching successful receipt exists. Other statuses are `pending`, `failed`, and
`blocked`. After an input changes, a previous receipt is retained but does not qualify as
current for the new input selection; the new selection usually reports `ready`.

Thrown API failures are instances of the exported `HeadlessError`, with a stable `code`,
human-readable `message`, immutable `details`, and an underlying `cause` when wrapping a
domain failure. `JSON.stringify(error)` includes code/message/details, not the cause or stack.
Classification uses explicit boundary conditions, not English message matching.

| Code | Meaning |
| --- | --- |
| `WORKSPACE_CLOSED` | An operation was attempted after disposal. |
| `STALE_DOCUMENT` | An edit omitted the reviewed document ID or supplied a stale one; details include expected/current IDs. |
| `ITEM_NOT_FOUND` | Model inspection/editing or worksheet updating targeted an unavailable current item/region. |
| `UNSUPPORTED_CONTENT` | A model operation targeted a non-model item, or a worksheet edit targeted a source/dataset/external-reference region. |
| `INVALID_INPUT` | Invalid model/input values, worksheet text/coordinates, or an asynchronous transaction callback was supplied. |
| `INVALID_WORKSPACE` | Open failed file verification, migration, admission or owner construction. |
| `OPERATION_REJECTED` | An installed-domain operation, callback, reentrant live call or expired transaction editor rejected the request. Wrapped failures retain their original `cause`. |

```ts
import { HeadlessError } from "manifold-canvas/headless";

try {
  workspace.setModelInput(model.id, input.id, 3, model.documentId);
} catch (error) {
  if (error instanceof HeadlessError && error.code === "STALE_DOCUMENT") {
    // Reinspect, review the changed state, and decide whether to retry.
    console.log(error.details.currentDocumentId);
  } else {
    throw error;
  }
}
```

Projection/result availability and asynchronous job completion continue to use structured
foundation statuses, not exceptions or invented error codes for failed numerical outcomes.

## Execution and effects

Native scalar/model-analysis methods use the canvas's installed executors. Computation is
always explicit. Merely reading retained results or opening/exporting a file does not run jobs.
Use a discovered request reference without constructing an internal request ID:

```ts
const model = workspace.models()[0];
const request = model?.requests[0];
if (!request) throw Error("No discoverable model computation request");
const job = workspace.compute(request.reference);
const completion = await job.completion;
if (completion.status === "retained") {
  console.log(completion.receipt.outcome);
}
```

Python sampling is **disabled by default**: the browser's relative-URL HTTP transport is not
installed. A trusted host may pass `{ artifactExecutor }` to either factory to enable it;
the injected executor receives the existing sampling job and cancellation signal. The host
owns that executor's network/process/security policy. Files cannot install executable handlers.

The [agent JSON helpers](#agent-json-helpers) and [file-based CLI](cli.md) provide JSON discovery, atomic declarative
edits, validation, semantic comparison and explicit native computation over this entry point.
There is no automatic local persistence, HTTP endpoint, MCP server, live-browser bridge,
or general arbitrary-code execution service.
The high-level authoring helpers cover scalar models and plain worksheet text; other installed canvas schemas
can be manipulated through validated command batches rather than duplicated domain logic.

## First-principles physics, uncertainty, and external compute APIs

In addition to workspace authoring and Design Space studies, `manifold-canvas/headless`
exports standalone TypeScript APIs for first-principles physics, uncertainty quantification,
multi-fidelity optimization, structured math, and explicit external compute integration.
All read/analysis calls are pure and side-effect-free; external adapter execution requires
explicit opt-in (`allowExecution: true`).

| Export | Behavior |
| --- | --- |
| `solveAcausalSystem(relations, pinned, options?)` / `solvePageAcausal(page, pinned, options?)` | Undirected relational physics solver using Hopcroft-Karp bipartite matching, Dulmage-Mendelsohn DOF checks, Tarjan BLT decomposition, symbolic SI dimensional inference, damped Newton-Raphson, and implicit-function sensitivities. `solvePageAcausal` inverts any existing worksheet without equation rewrites (accepting `@symbol` or region IDs in `pinned` and `options.unpin`). |
| `propagateUncertainty(page, specs, options?)` / `solveReliableDesign(page, request)` | Sub-millisecond uncertainty propagation via forward-mode dual-number autodiff (FOSM 1σ, variance share breakdown, analytic Cpk/yield) and affine-arithmetic worst-case intervals across worksheet, 2D blueprint, and transient ODE gates. `solveReliableDesign` performs Reliability-Based Design Optimization (RBDO) over `margin - z_target * sigma >= 0` with deterministic Monte Carlo verification. |
| `compileAndSolveConservationNetwork(spec, prefix?)` / `materializeConservationNetwork(session, spec, options?)` | Typed multi-domain bond-graph / MNA conservation network compiler (`thermal`, `electrical`, `mechanical`, `rotational`, `fluid`) with automatic Kirchhoff equation synthesis, solid-body mass/inertia/thermal-capacitance derivation, spatial-proximity thermal auto-coupling, and clearance checks. `materializeConservationNetwork` writes the compiled network into a live `RegionSession` as a validated `NestedModel` in one Undo step. |
| `analyzeBreakthroughRadar(page, request)` / `synthesizeTopologies(page, request)` | `analyzeBreakthroughRadar` computes KKT Lagrange constraint shadow prices and Envelope-Theorem / finite-perturbation technology-lever sensitivities across active gates. `synthesizeTopologies` enumerates multi-slot subsystem grammars obeying `requires`/`excludes` rules, optimizes continuous sizing per topology, and returns the global Pareto frontier and regime crossover intervals. |
| `runMultiFidelityOptimization(request)` | Async Trust-Region Surrogate-Corrected Multi-Fidelity Optimizer (`L0` analytical + `L2` authoritative oracle) using augmented Multiquadric or Thin-Plate-Spline RBF discrepancy surrogates (`fitDiscrepancySurrogate`). Supports both direct L0/L2 oracles and Manifold `Page` + `ExternalComputeRegistry` workflows (strictly requiring `allowExecution: true` for L2 execution). |
| `assimilateBenchTelemetry(page, request)` / `detectModelDiscrepancy(input)` | Live Bayesian MAP parameter assimilation and Laplace posterior covariance / 95% credible intervals from inline bench observations or imported CSV datasets using autodiff Jacobians. `detectModelDiscrepancy` runs Rao-score basis projection over post-assimilation residuals to distinguish unmodeled physics (bias, nonlinearities, cross-terms, thermal feedback) from white sensor noise. |
| Structured math (`structuredMath`) | Units-aware immutable complex, impedance, frequency-response, vector, and matrix primitives (`complexQuantity`, `polarQuantity`, `fromRealQuantity`, `cadd`/`csub`/`cmul`/`cdiv`/`cneg`/`cconj`/`cabs`/`carg`/`cpow`/`cparallel`, `impedanceR`/`impedanceL`/`impedanceC`, `bodeResponse`, `vectorQuantity`, `matrixQuantity`, `vadd`/`vsub`/`vscale`/`vdot`/`vcross`/`vnorm`/`vunit`, `madd`/`msub`/`mscale`/`mtranspose`/`mmul`/`mvec`/`mdet`/`minv`/`mlinsolve`, `MAX_STRUCTURED_DIM`). |
| `ExternalComputeRegistry` | Host-owned registry for sanctioned, unit-checked external compute adapters (`EXTERNAL_COMPUTE_PROTOCOL_VERSION`, `createLocalBuiltinAdapters`, `createSubprocessPythonExecutor`, `validateAdapterSpec`, `validateExternalInputs`, `validateExternalOutputs`). Enforces explicit `allowExecution: true` opt-in, SI dimension validation, SHA-256 content-addressed LRU receipt caching, and `physicalValidity: "not-assessed"`. |

## Agent JSON helpers

The `manifold-canvas/agent` entry point provides versioned, immutable JSON-facing contracts
without filesystem or transport effects:

```ts
import {
  AGENT_PROTOCOL_VERSION,
  agentCapabilities,
  inspectWorkspace,
  summarizeWorkspace,
  summarizeWorksheet,
  type CompactAgentSnapshot,
  editWorkspace,
  validateWorkspace,
  compareWorkspaces,
  type AgentSnapshot,
} from "manifold-canvas/agent";
```

| Export | Contract |
| --- | --- |
| `AGENT_PROTOCOL_VERSION` | Current JSON protocol version, initially `1`. |
| `agentCapabilities()` | Operations, edit JSON Schema, creatable model families and the default local automation profile. Does not introspect executors a trusted host injects. |
| `inspectWorkspace(workspace)` | Immutable `AgentSnapshot` of document identity/root, worksheet and discovered models. Includes public projections and receipt summaries, not raw persistent collections or receipt context maps. |
| `summarizeWorkspace(workspace)` | Immutable `CompactAgentSnapshot`, marked `view: "compact"`, retaining values/units/statuses but omitting provenance trees, request references and receipt keys. Existing `inspectWorkspace` output is unchanged. |
| `summarizeWorksheet(workspace)` | Compact worksheet source, quantities/units, diagnostics and constraint summaries. Does not inspect models. |
| `editWorkspace(workspace, unknownPayload)` | Validate a plain JSON batch and publish through the existing atomic transaction. Return the accepted document ID and creation alias mapping. |
| `validateWorkspace(workspace)` | Report content issues after native admission. Does not execute or certify physical validity. |
| `compareWorkspaces(before, after)` | Compare two owners' public semantic snapshots without mutation or execution. Not an exhaustive archive comparison. |

The [CLI reference](cli.md) owns the shared JSON edit, validation, comparison and result-status
contracts, including [compact versus full discovery](cli.md#compact-discovery-and-focused-details).
These helpers share the headless owner's admission and mutation paths; they do
not create a second operation engine. Always dispose owners you create. A future MCP or
service adapter should use these owners rather than reimplement domain logic.

## Verification

See the [development guide](../development/README.md#checks) for the public headless/agent
contract checks and broader repository gates.
