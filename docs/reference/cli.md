# CLI reference

This page defines Manifold's local CLI contract. For the discover → edit → check → compute
workflow and a complete edit example, start with the [agent guide](../guides/agents.md).
The interface is experimental, not a stable protocol guarantee. Requires Node 22.18+.
The [installation guide](../guides/agent-tools.md) covers the standalone built package;
source-checkout use requires `npm ci` at the repository root. Registry publication is a
separate maintainer action.

## Run

From the repository root:

```sh
node apps/canvas/tools/manifold.mjs --help
node apps/canvas/tools/manifold.mjs capabilities --json
```

The installed package provides `manifold`. Checkout-only examples below invoke
`node apps/canvas/tools/manifold.mjs` directly; no global installation or generated
package build is required. The old private canvas package no longer owns a competing
`manifold` binary.

The installed package additionally provides `manifold --version`, `doctor`,
`mcp-config`, `mcp` and the `manifold-mcp` executable. These launcher commands do not
change file-command protocol versions. `mcp-config` prints absolute installation paths;
`doctor [--canvas-url URL]` returns a JSON prerequisite report (exit 0 ready, 1 unavailable,
2 invalid arguments). Doctor's bounded, no-redirect local HTTP/title check does not
authenticate a server, connect a tab or grant authority. `mcp` takes no flags; configure
the target with `MANIFOLD_CANVAS_URL`. See the [MCP reference](mcp.md).
`--version` prints the package version as plain text. No command installs updates.

All file-command results are JSON on stdout, one response per invocation. `--json` is accepted
but unnecessary. Errors are JSON on stderr. Help is human-readable. No command prompts.
Every response has `protocolVersion: 1`; discovery and mutation responses expose the
reviewed/current `documentId`. Separate invocations do not share session history.

## Commands

All paths are relative to the calling process's working directory. `--output` destinations
must not exist. Options are command-specific; unknown or duplicate options reject.
`--help` (or `-h`) prints human-readable help.

| Command | Arguments and options | Result |
| --- | --- | --- |
| `capabilities` | None | Operations, edit JSON Schema, built-in model families and default execution profile. |
| `create` | `--output FILE` | Empty native workspace plus its inspection snapshot and output path. |
| `inspect` | `FILE [--compact]` | Document identity/root ID, worksheet and model snapshots. |
| `worksheet` | `FILE [--region ID] [--compact]` | Effective worksheet context, regions and document ID. |
| `design-space` | `FILE [--problem ID or --plot ID] [--offset N --limit N] [--index N] [--case N or all]` | Discover problems, plots, scenarios, variables and checks. Select one problem or plot to inspect its search. |
| `design-space` | `FILE --problem ID --adaptive N [--stress] [--index K] [--reference K] [--selection I,J] [--case N or all] [--offset N --limit N]` | Sample the continuous bounds of a named problem without evaluating its grid. |
| `design-space` | `FILE --problem ID --adaptive N [--stress] --improvements [--expansion FRACTION] [--improvement-inputs ID,ID]` | Screen one change at a time when no sampled design meets every check and goal limit across all cases. |
| `design-space` | `FILE --problem ID --live-options` or `FILE --problem ID --live FILE [--discovery]` | Discover or evaluate a live design, holding inputs or rebalancing selected variables. |
| `design-space` | `FILE --source ID [--source-options FILE]` with `--live-options` or `--live FILE [--discovery]` | Infer a trial from an input, equation, response plot or worksheet model. |
| `design-space` | `FILE --problem ID --adaptive N [--stress] --levers [--lever-options FILE]` | Test additional worksheet inputs as design variables under the existing checks, cases and goal limits. |
| `models` | `FILE [--compact]` | Discovered models and document ID. |
| `worksheet-components` | `FILE` | Reusable scalar instances with port choices, unavailable instances, and previously placed worksheet copies. |
| `architecture` | `FILE --problem ID [--routes FILE \| --scenario ID] [--index N]` | Discover worksheet model connections or compare a trial or saved scenario against the active design. |
| `architecture` | `FILE --problem ID --understand` | Trace worksheet equations behind saved goals and requirements. |
| `architecture` | `FILE --problem ID --combination-options` | List eligible variables, current values, bounds and search capacities. |
| `architecture` | `FILE --problem ID --combinations FILE` | Search for variable changes that meet all saved checks and goal limits. |
| `architecture` | `FILE --problem ID --probe FILE` | Test one worksheet input in base units against nominal and saved cases. |
| `architecture` | `FILE --problem ID --synthesize FILE` | Generate candidate connections between worksheet components. |
| `architecture` | `FILE --problem ID --search FILE` | Optimize separate systems or combinations of component changes across shared goals. |
| `model` | `FILE --model ID [--compact]` | One discovered model description. |
| `edit` | `FILE --changes JSON_FILE --output FILE` | Current document ID, accepted alias mapping and output path. Supports raw IDs, `$alias`, and `@symbol` / `@subsystem.symbol` references. |
| `study` | `FILE [--request JSON_FILE]` | Run a composable unified study (`gates`, `levers`, `solve`, `closures`, `pareto`, `yield`, `bom`, `variants`, `bode`, `acausal`, `uncertainty`, `rbdo`, `radar`, `topologies`, `assimilate`, `conservation`, `consistency`, `critique`, `flip`) over all active worksheet, 2D blueprint, transient ODE, and corner gates. |
| `dsl` | `FILE --export [--include-ids] [--include-layout]` \| `--from-dsl FILE --output FILE` \| `FILE --patch FILE --output FILE` | Export a deterministic multi-domain `.msys` declarative text representation (`subsystem`, `variant`, `corner`, `closure`, `blueprint`, `ode`, `mission`, `catalog`, `bom`, `external`), build a fresh native workspace from DSL source, or patch an existing workspace atomically by symbol name. |
| `ci-check` | `FILE [--min-yield PCT] [--yield-sigma PCT] [--yield-samples N] [--yield-seed N] [--report FILE] [--format json\|markdown]` | Verify all multi-domain gates, validation status, and optional Monte Carlo yield on a `.manifold` or `.msys` file and optionally write a Markdown PR report (exit 0 on pass, 3 on failure). |
| `canvas` | `FILE [--request FILE]` | Inspect canvas objects, positions, scenarios, groups and plots, or run any [`inspect_canvas`](mcp.md) query except `indexedCsv` from a JSON request. |
| `check-model` | `FILE.py\|DECLARATION.json [--function NAME] [--allow-execution] [--python PATH] [--yield-sigma PCT] [--min-yield PCT] [--format markdown] [--report FILE]` | Check a [Python model](#python-models) with the worksheet's gates, corners, critique, flip and yield. |
| `external` | `FILE [--node ID] [--models FOLDER] [--allow-execution --output FILE]` | List external compute nodes, including Python blocks, and their state. With `--allow-execution`, run them and store the results in a new file. |
| `validate` | `FILE [--strict]` | Admission/content report; strict mode exits 3 when issues exist. |
| `diff` | `BASELINE CANDIDATE` | Document IDs, shared-identity flag and semantic region, model, plot study and scenario changes. |
| `compute` | `FILE --request ID --output FILE [--timeout-ms N]` | Request ID, document ID, completion/receipt summary and output path. |

All commands accept `--json`. Responses carry `protocolVersion: 1`; it identifies the
initial contracts, not a guarantee of package stability. The capabilities JSON Schema
describes edit payload structure; domain checks and revision/alias rules still apply.

## Discovery and result statuses

`inspect` returns the stable document identity, current authored root ID, effective worksheet
snapshot, and discovered scalar models. `worksheet` focuses on text, quantities, diagnostics,
positions and constraint outcomes. `models` and `model` expose public input IDs, declared
units, defaults, bindings, numeric edit bounds, output projections and computation requests.
These cover existing built-in and authored scalar models, not every canvas schema or analysis.
Use `capabilities` to discover creatable model families and the JSON Schema for edit payloads.

Never guess region IDs, storage schema names, selector structures, or computation request IDs.
IDs are opaque. Labels are not unique identifiers. Model literal inputs use the port's declared
unit. Worksheet quantities use solver base units, not necessarily the source's written unit.
Missing/unresolved quantities are not zero; inspect diagnostics and projection status.
`numericEdit` bounds are software limits, not physical-validity constraints.

Request result status is separate from a derived projection: `ready` means no matching checked
receipt, `current` means a matching successful receipt, and other statuses are `pending`,
`failed`, and `blocked`. Available receipt summaries include the evidence ID, execution key,
outcome, and physical validity. Projection provenance remains available for inspection; raw
persistent document collections and receipt context maps are deliberately not exposed.

In a new v3 worksheet edit, `lb` is pound mass, `lbf` is pound force and `nmi` is
nautical miles. New edits normalize `220 lb` and `8 nmi` to explicit `[lb]` and
`[nmi]` units. Use brackets directly to disambiguate a variable with the same name.
When rounding hides a comparison difference, read `constraint.boundary` alongside
the unrounded quantity, bound and verdict.

Version 3 worksheets also support bounded user-defined functions with dimensional
checking and cycle detection (`fn name(a, b) = expr`) alongside built-in complex/impedance
and vector helpers (`z_mag`, `z_phase`, `z_rlc_mag`, `z_rlc_phase`, `z_par_mag`, `db20`,
`db10`, `norm2`, `norm3`, `dot2`, `dot3`, `cross_z`). Reactive external compute nodes
(`kind: "external"` live view panels) bind worksheet inputs and outputs to registered
adapters with content-addressed cached receipts; external execution is strictly opt-in
and never runs implicitly during CLI reads or file opening.

### Compact discovery and focused details

Discovery remains **full by default**, preserving existing protocol-1 responses. Opt into
`--compact` on `inspect`, `worksheet`, `models` or `model`. Compact responses are marked
`view: "compact"`; they are additive views, not a silent change to the full contract.
`capabilities.discovery` advertises supported views and the default.

Compact output retains document IDs for guarded editing, region IDs/source/classification,
editable flags, derived values/units, diagnostics, constraints, model input IDs/declared units,
defaults/bindings/edit bounds, output values and computation statuses. Available receipt
summaries retain IDs, outcomes and physical-validity markers. Unresolved projections retain
status/reason; quantities remain null when unavailable. Reads never compute or mutate.

Compact worksheet quantities omit dimension vectors and positions; constraints have `pass`,
`bound` and `unit` (null if unavailable), not the expression tree. Compact model projections
use `{ status: "resolved", type: "scalar", value, unit }` for scalars, rather than the full
projection/provenance object. Other resolved projection types retain their JSON value.
Request references, revision/definition IDs, dependencies and receipt keys are omitted;
input bindings remain explicit and may contain qualified references. Receipt outcomes retain
meaning and may still contain structured output. Compact is not pagination or a byte cap.

For full selectors, provenance, dimensions or receipt keys, omit `--compact`. Focus detail
with `model FILE --model ID` or `worksheet FILE --region ID`. The region filter returns the
usual worksheet envelope with a single region and rejects an unknown ID as `ITEM_NOT_FOUND`.
Compact requests retain their opaque ID, which the CLI accepts as `compute --request ID`;
TypeScript callers can use `workspace.reference(request.id)` before `compute`.

## Atomic edits

Payloads contain `expectedDocumentId` and an `edits` array. Obtain the schema with
`capabilities` and see the [agent guide](../guides/agents.md#2-submit-a-bounded-candidate)
for an example. Each edit has an `operation` and its fields:

| Operation | Required fields | Optional fields |
| --- | --- | --- |
| `createEquation`, `createNote` | `text` | `as`, `at` |
| `updateEquation`, `updateNote` | `region`, `text` | None |
| `createPlot` | `output`, `input` | `extraOutputs`, `at`, `as` |
| `saveEngineeringProblem` | `name`, `space` | `id` to replace, `limits`, `stress`, `as` on creation |
| `removeEngineeringProblem` | `id` | None |
| `saveDiscovery` | `problem`, `name`, `live` | Discovery `id` to replace or `as` on creation, [`view` for a branch](mcp.md#saved-discoveries) |
| `branchSearch` | Live view region `id`, search `panel`, `name` | `live`, `space`, `limits`, `stress`, `as` for the new view |
| `createLiveView` | `view` | `at`, worksheet model `scope`, `as` |
| `setLiveView` | `id`, complete `view` | `preserveSelection: true` without `view.selection` to retain selected rows |
| `removeDiscovery` | `problem`, `id` | None |
| `setDesignSpace` | `plot`, `space` | None |
| `pinDesignSpace` | `plot` | `readings`, `at`, `as` |
| `keepProblemDesign` | `problem`, `inputs`, `name` | `stress: true` to recheck the saved plan |
| `keepDesignPoint` | `problem` or `plot`, `index`, `name` | None |
| `createModel` | `family` | `as` |
| `createReusableModel` | `name`, `source`, `at` | `as` |
| `insertWorksheetComponent` | `instance`, `revision`, `prefix` | `bindings`, `at`, `as` |
| `setSystemGraph` | `problem`, `spec` | None |
| `saveArchitecture` | `problem`, `name`, `routes` | `inputs`, `stress`, `as` |
| `selectScenario` | `scenario` | None |
| `setModelInput` | `model`, `input`, `value` | None |

`at` has finite canvas coordinates `{ x, y }`. Text must be nonempty and within 5,000
characters. Literal model inputs must be finite and within ±1e12, in the declared input
unit. The [worksheet authoring contract](headless-api.md#worksheet-authoring-and-transactions)
defines draft handling and note/equation classification. Unknown fields and operations reject
rather than being silently ignored.

The canvas's inline worksheet handle changes a literal assignment. To make the
same edit without a pointer, inspect `worksheet FILE --region ID`, then use
`updateEquation` with the same name and authored unit (for example, `x := 252 mm`).
Inspect or validate the candidate before accepting it: unlike a quick drag, a
source edit can intentionally retain an unresolved draft. Pointer ticks and
transient drag previews are not agent operations.

Creation's optional `as` names match `[A-Za-z][A-Za-z0-9_-]*`, are unique within the batch,
and are returned as an `aliases` object mapping names to accepted IDs. `$name` in a subsequent
`region`, `model`, `problem` or `plot` field refers to that creation. The same syntax works for plot input
and output IDs, variable IDs, objective and requirement IDs and case or problem input keys.
Forward, unknown and cross-batch aliases
reject. Use returned IDs in later invocations. A batch has at most 1,000 operations.

All edits publish through one existing headless transaction: one accepted root and one
in-process Undo step. Any rejected operation aborts the entire batch. Stale document IDs
reject before edits. A successful edit may retain incomplete/unresolved source as a draft,
just as the canvas does; editing success does not mean the mathematics is valid.

## Author a reusable model

Use `createReusableModel` to publish a new scalar definition and place its first
instance, pinned to that definition revision. For example, this `edits` array
defines conveyor shaft power and adjusts the instance speed to 5 m/s.

```json
[
  {
    "operation": "createReusableModel",
    "name": "Conveyor",
    "source": {
      "rows": [
        { "id": "pull", "text": "pull = 14 N", "mathVersion": 3 },
        { "id": "velocity", "text": "speed = 3 m/s", "mathVersion": 3 },
        { "id": "shaft", "text": "power = pull*speed", "mathVersion": 3 }
      ],
      "inputs": ["pull", "velocity"],
      "outputs": ["shaft"]
    },
    "at": { "x": 20, "y": 60 },
    "as": "belt"
  },
  { "operation": "setModelInput", "model": "$belt", "input": "velocity", "value": 5 }
]
```

Give the model a name of 1–160 characters and supply canvas coordinates within
±1,000,000. Use 1–32 self-contained, uniquely named assignments of up to
1,200 characters each. Each row needs a unique ID matching
`[A-Za-z][A-Za-z0-9_-]{0,60}`. Set `mathVersion` to 2 or 3 per row.
Omitting it uses the authored-model default of v1. List literal row IDs in
`inputs` and at least one row ID in `outputs`. References inside equations use
the assigned names. The compiler checks dependencies, dimensions, finite
values and the 256-node model graph limit before publishing.

The alias names the new instance. Creation leaves existing definitions
unchanged and does not execute a checked computation. Inspect
`model FILE --model ID` or `worksheet-components FILE` for the pinned
`source` and effective input values. In the example the template retains
3 m/s. Use the accepted instance revision in a subsequent placement batch.

## Reuse a model in a worksheet

Run `worksheet-components FILE`. Inspect `items` for available instances, input
ports and compatible `choices`, and `unavailable` for exclusions. Copy the
instance ID and its current revision into the edit. The suggested prefix avoids
existing names. A custom prefix must match `[A-Za-z][A-Za-z0-9_]*` and leave
the generated symbols unique. The returned output symbols use the suggested prefix.

To reuse a spring model and drive it from a live worksheet quantity, replace the
instance and revision placeholders below with the values from discovery.

```json
[
  { "operation": "createEquation", "text": "stroke = 3 mm", "as": "stroke" },
  {
    "operation": "insertWorksheetComponent",
    "instance": "spring-instance-id",
    "revision": "instance-revision-id",
    "prefix": "front",
    "bindings": { "displacement": "$stroke" },
    "as": "support"
  },
  { "operation": "createPlot", "input": "$stroke", "output": "$support.outputs.force" }
]
```

`bindings` maps input port IDs to worksheet region IDs or earlier aliases.
Omit an input to keep its current value, capture a CSV observation as a value,
or include its linked upstream model. A shared upstream instance appears once
per insertion. Subsequent changes to the scalar models leave these editable
worksheet copies alone. Worksheet links remain live.

`$support` names the folded model. Use `$support.inputs.PORT` or
`$support.outputs.PORT` as region IDs in later edits in the same batch,
including bindings on another component and objectives in a design problem.
If the driver and responses belong to different models, `createPlot` places
the plot in their nearest shared scope.
The accepted `aliases` map omits the leading dollar sign. Reinspect
`worksheet-components FILE` for `placed` models, their current ports and
`componentOrigin`. Its instance, revision, definition, definition revision
and source-row-to-region mapping record the original placement. Inspect
`worksheet FILE` for current equations and values after local edits.

## Define a system graph

Inspect `architecture FILE --problem ID` and read `options.system`. Each entry
in `models` identifies a worksheet model, whether it is active in the current
design, and its public ports. Each port includes a worksheet region ID, role,
base unit, optional type and whether it is `adjustable`. Edges use worksheet
model IDs in `from` and `to`, and region IDs in `source` and `target`. Check
`issues` for conflicts in the current system.

To change the rules, copy `options.system.spec` and preserve the entries you
want to keep. Submit all three arrays in a guarded `edit` batch. Replace the
illustrative IDs below with IDs from discovery. The problem and nested IDs
can also reference creations earlier in the batch, including `$pump` for a
placed worksheet model and `$pump.inputs.speed` for one of its ports.

```json
{
  "operation": "setSystemGraph",
  "problem": "problem-id",
  "spec": {
    "portTypes": [
      { "port": "shaft-output-id", "type": "mechanical power" },
      { "port": "shaft-input-id", "type": "mechanical power" }
    ],
    "relations": [
      { "model": "pump-id", "kind": "alternative", "other": "variable-pump-id" },
      { "model": "variable-pump-id", "kind": "requires", "other": "controller-id" }
    ],
    "variables": [
      { "model": "variable-pump-id", "input": "speed-id", "low": 100, "high": 150 }
    ]
  }
}
```

- Type names distinguish compatible signals with the same dimensions. Two
  typed ports must agree on a direct connection. Unspecified types leave
  the usual dimension checks in place.
- `requires` means that when `model` contributes to a goal or requirement,
  `other` must also contribute. `excludes` forbids simultaneous use. Once
  a model lists any `alternative` entries, its output substitutions must
  come from the listed models. The direction matters.
- Assign conditional variables only to `adjustable` inputs of the indicated
  model. Supply increasing finite bounds in the port's base unit. Architecture
  search varies that input when its component and input contribute to the
  study. Keep the entire returned set of inputs when saving a design.

Three empty arrays clear the rules. After an edit, inspect `issues` again.
New rules may expose a conflict in an existing design. Use route previews
or search to test a compatible replacement. Rules belong to the saved
problem and leave the shared equations unchanged.

## Trace worksheet dependencies

Discover a saved problem with `design-space FILE`. Run
`architecture FILE --problem ID --understand` to trace the active worksheet
from the problem's objectives and requirements, even without worksheet models.
Record `documentId` and the `active` scenario. Read `understanding` as follows.

- Start with the region IDs in `goals` and `requirements`. Look them up by
  `id` in `nodes`. Follow `inputs` upstream or `consumers` downstream.
  `impact` identifies reachable goals and requirements. A dependency alone
  does not establish how much a result changes. Use `roles`, `text` and
  `reading` to distinguish inputs, calculations and checks. `model` identifies
  the owning worksheet model where one exists.
- Use `groups` for a shorter view of the calculation. Inspect each group's
  `output`, `members` and `inputs`. These are inferred from dependencies.
  They do not create editable model boundaries or physical port types.
- Inspect `baseline.cases` for nominal and named case goals and requirement
  margins. For supported `min` and `max` expressions with named operands,
  `selectors` gives the calculation ID and controlling operand IDs for each
  case in order. Multiple IDs indicate a tie. An empty list means the
  controller could not be determined.

To try a change, choose a node with an `axis`. Saved constants are excluded.
Use its region ID as `input` and supply a finite `value` in base units.
For a study variable, `axis.range` gives its saved low and high bounds in base units.
Convert a value in the authored unit with `value = authored * axis.scale + axis.offset`. For example, a
250 mm trial uses the following file, substituting the discovered ID.

```json
{ "input": "length-region-id", "value": 0.25 }
```

Run `architecture FILE --problem ID --probe trial.json`. For each changed
nominal reading, compare the node's original `reading` and its `preview`.
Use the case results for numerical comparisons. Compare
`understanding.probe.after` with `understanding.baseline` and compare
`probe.selectors` with `selectors`. Check `probe.overriddenCases` for
operating cases with a fixed value for that input. `outsideBounds` lists
study variables outside the saved ranges for each design. These reads test the
worksheet and saved cases without optimizing, drawing stress samples or
applying score filters. Use either flag separately from other architecture
options. To change an editable quantity, submit a separate guarded
`updateEquation` with the reviewed source in its authored unit and recheck
the study.

## Find combinations of input changes

Run `architecture FILE --problem ID --combination-options`. The active scenario
supplies the starting values and connections. Inspect `combinations.variables`
for the saved variables and any active conditional variables. Each row has an
`id`, `name`, current `value` and `low` and `high` bounds in base units.
Use `(value - offset) / scale` for the displayed `unit`.

Run `architecture FILE --problem ID --combinations plan.json` with a plan
like the following, using a budget within the reported capacity.

```json
{ "budget": 128 }
```

- `budget` is a positive integer up to `combinations.capacity`. It counts
  new designs tested, including checks that undo one change. The baseline
  is evaluated separately.
- To limit which variables may change, set `inputs` to a nonempty list of
  distinct variable IDs. Omit it to unlock all. Unlock any variable whose
  starting value falls outside its saved bounds.
- For the saved deviations, add `"stress": true` and use
  `combinations.stressCapacity` as the maximum.
  Use these architecture commands separately from other architecture reads.

Inspect `combinations.baseline` and `baselineIssues` first. If the current
design meets the study, the search stops with zero additional tests.
Otherwise, compare `tested`, `matched` and `unresolved`. All three counts exclude
the original design. Every row in `combinations.alternatives` satisfies the saved requirements
and goal limits across all cases and any requested deviations. The search
retains one example per set of changed inputs, ordered by fewest changes
then smallest `distance`. Distance sums each absolute change divided by the
corresponding variable's range. This is a measure of movement, independent
of engineering cost.

For each entry, inspect `point.cases`, `point.scores` and `changes`. Each
change reports an `input` ID, `before` and `after` values in base units.
`without` lists issues when restoring that input while holding the others
at the candidate values. If the original input is outside the saved bounds,
the range itself blocks the reset and the reason is returned without another
solve. An empty list means the reduced design still
matches. An absent field means no result is available for that reset.
The evidence is specific to those values. Other combinations may work.
If no match was sampled, inspect `closest.issues` when available. A miss
cannot establish infeasibility.

To keep a reviewed match, use `saveArchitecture` with the same problem ID,
a new name, `routes: []`, the complete `point.inputs` and the same `stress`
setting. This rechecks and activates the design. The search itself leaves
the worksheet unchanged.

## Compare architectures

Use `design-space FILE` to find a saved engineering problem. Run
`architecture FILE --problem ID` and record `documentId` and `active`. Inspect
`options.ports` for exposed model inputs and outputs, their current equations
and dimensionally compatible `choices`. Review `options.swaps[].routes` for
suggested substitutions, including how the replacement receives its inputs.
Check the engineering meaning of each connection even when the units match.
`options.scenarios` lists saved IDs and their scenario-specific connections.

Preview with `architecture FILE --problem ID --routes routes.json`. The file
contains a JSON array of pairs of worksheet region IDs. Each `target` port
takes the value of its `source`, preserving downstream references. For example,
to pass a common load to a second drive and use its power calculation, replace
the example IDs with inspected IDs.

```json
[
  { "target": "second-load", "source": "first-load" },
  { "target": "first-power", "source": "second-power" }
]
```

The routes are checked together. Each target must be unique. Variables,
case inputs, constants, uncertainty and stress inputs stay available to the
study. Cycles, incompatible sources and proposals with no change are rejected.
Use `--scenario ID` instead of `--routes` to compare a saved scenario, including
its saved assumptions. Neither preview changes the active design.

Inspect `comparison.goals` and compare `before.baseline` and `after.baseline`
across nominal and named cases. Check `comparison.disconnected` for inputs that
no longer affect any goal or requirement. Each side's `grid` reports `total`,
`passed`, `unresolved` and `best` across the saved grid. If `gridIssue` is
present, only baselines were evaluated. The preview excludes score filters and
stress sampling. Recheck shortlisted designs with the saved study and stress plan.

When a grid is available, `comparison.changes` reports how the feasible
region moved. The character at zero-based index `i` in `states` is `+` for
`gained`, `-` for `lost`, `=` for `retained`, `.` for `neither` and `?` for
`unresolved` or mismatched coordinates. Each field counts designs in that
category. For each axis in `changes.axes`, look up the base-unit coordinate
at `values[Math.floor(i / stride) % values.length]`. Convert it to the
indicated display unit with `(value - offset) / scale`.

Add `--index N` to a preview to inspect `comparison.point.before` and
`comparison.point.after`. Each includes inputs, objectives, case outcomes and
requirement margins. For instance, inspect the first `-` to find a constraint
that now fails. Switch scenarios to work on the routed design. Promotion to
Original is only available for input changes.

To keep a trial, include the reviewed routes in a guarded `edit` batch with
`{"operation":"saveArchitecture","problem":"problem-id","name":"Second drive","routes":[{"target":"second-load","source":"first-load"},{"target":"first-power","source":"second-power"}],"as":"drive"}`.
This creates and activates a uniquely named scenario, inheriting active
assumptions and connections. Use `{"operation":"selectScenario","scenario":"original"}`
to switch back to Original. Either operation accepts earlier creation aliases
for IDs, including component ports in routes and `$drive` as a scenario ID.

## Generate systems

Use `architecture FILE --problem ID` to find eligible input IDs under
`options.synthesis.targets` and model IDs under `options.synthesis.components`.
Run `architecture FILE --problem ID --synthesize plan.json` to preview new
connections. Start with `{"budget":256}`. To explore paths through a specific
component, substitute IDs from discovery into the following plan.

```json
{
  "budget": 256,
  "targets": ["battery-load-input"],
  "required": ["recovery-model"],
  "typedOnly": true
}
```

- `budget` is a positive integer. Exploring a partial path, a complete system
  or a combination can each consume a step. Check `synthesis.examined` and
  increase the budget if `synthesis.truncated` is true.
- `targets` selects one or more eligible inputs. Each candidate uses at least
  one selected input. Omitting this list explores wired and explicitly typed
  inputs. Include a literal input without a type explicitly to explore it.
- `required` lists models that must all contribute to each candidate. Omit it
  or pass an empty list to allow any combination.
- `typedOnly` requires explicit matching signal types at both ends of each new
  connection. It defaults to true when any eligible target has a type. Set
  it to false to also explore connections missing labels.

Review `synthesis.candidates` and the counts by reason in `synthesis.rejected`.
Each path runs from the original upstream region, or a compatible model output
for a literal input, through the model IDs in `via` to the target input.
Check `active` model IDs, `untyped` connection counts and the full `routes`
for additional substitutions. A valid connection can still fail a design
requirement. Test feasibility in a separate [search](#search-architectures).
Copy just the `name` and `routes` of each reviewed candidate into `moves`, set
`independent` to true and allow one extra architecture for the active design.

## Search architectures

Use `architecture FILE --problem ID` and inspect `options.moves`. Each move
has a name and a group of routes to apply together. Discovery includes
substitutions on the paths to objectives or checks, compatible components
that can be inserted into an existing connection, and route groups from
other scenarios. Only their connections are reused. The active design
supplies the starting assumptions. Check the engineering meaning of each
route before evaluating a design.

Run `architecture FILE --problem ID --search search.json` with a JSON object
like this one, choosing a budget within `options.capacity`.

```json
{ "budget": 64, "maxArchitectures": 12 }
```

- `budget` sets the adaptive sample count per architecture. Add `"stress": true`
  for the saved stress plan, using `options.stressCapacity` as the maximum.
- `maxArchitectures` includes the active system, individual changes and
  combinations. Unsuccessful attempts count toward the maximum. Increase it
  when `search.truncated` is true to explore more combinations.
- Omit `moves` for discovery. To specify which changes can be combined, pass
  `moves` as an array of `{name,routes}` objects in the discovery format.
  An empty array evaluates the active system only. Use the same region IDs as
  for route previews. Run `--search` separately from `--routes`, `--scenario`,
  `--index`, `--synthesize`, `--understand`, `--probe`, `--combination-options`
  and `--combinations`.
- Set `"independent": true` to optimize each supplied or discovered move
  separately alongside the active system. The default also tries combinations.

Inspect `search.goals` for score directions, targets and saved limits. In
`search.runs`, the active design comes first. Review each run's `error` and
`disconnected` drivers. The search also tests preliminary frontier inputs on
architectures with matching variable sets. Inspect each run's `variables`
for the exact input IDs, including any active conditional inputs. Systems with
different variable sets still compete on the same objectives. The total
`evaluated` includes these `replayed` designs. `passed` counts designs satisfying the requirements across all cases.
`eligible` counts those also meeting saved goal limits. `best` is the
highest-ranked eligible design or null. `localCount` counts locally
nondominated designs and `frontierCount` counts survivors across systems.

`search.frontier` contains sampled trade-offs across eligible designs. Each
row has a zero-based `run` index and a `point` with exact base-unit inputs,
case results and scores. Coverage depends on the proposed connections,
budgets and modeling assumptions. A sampled frontier cannot certify a
global optimum.

To keep a row, propose `saveArchitecture` with a unique `name`, the same
`problem`, `routes` from `search.runs[row.run]`, `inputs` from
`row.point.inputs` and the same `stress` setting. Empty routes are valid for
keeping inputs on the active architecture. The command rechecks the exact
inputs against the bounds, cases and limits, including the saved stress plan
when requested. It saves and activates one scenario. A route-only proposal
omits both `inputs` and `stress`.

## Design Space

Run `design-space FILE` to list `problems`, plots, active and saved scenarios,
and the available `options.inputs`, `options.outputs` and `options.requirements`.
Inputs and outputs belonging to a worksheet model include `model.id`,
`model.name` and `model.role` (input, output or internal). Use the region ID
when setting variables and objectives. Internal calculations remain available.
Use `saveEngineeringProblem` with a unique name and the same `space` as a plot
study. Optional `limits` map objective IDs to score thresholds. Updating by ID
replaces the settings. Include `limits` and `stress` to retain each one. Investigations stay
with the problem. Removing it deletes those investigations too.

Run `design-space FILE --problem ID` to inspect the saved filters and case in
`explorer`, including the exact current worksheet evaluation in `explorer.baseline`.
Use `--case all` to override a single case. The unfiltered grid is in `results`.
When `explorer.gridIssue` explains why the grid was skipped, `results` is null
and a grid index is unavailable. To keep a passing point use
`keepDesignPoint` with `problem`, `index` and `name`.

For an adaptive preview, run `design-space FILE --problem ID --adaptive 128`.
The positive integer budget counts designs. Each design runs across nominal and
every named case. By default a preview must fit 10,000 evaluations and retain at most
100,000 values each for coordinates, goal readings and requirement checks.
Read `explorer.adaptive.maximum` for the problem’s capacity and
`explorer.adaptive.evaluations` for work represented by the samples.
`explorer.adaptive.coverage` lists each variable’s distinct sample count and
largest unsampled interval in base units. Small gaps on individual axes can
still hide large untested regions in the joint design space.
`results` stays null because the grid was skipped. Adaptive sampling explores
continuous bounds independently of grid steps, explicit ticks and uncertainty
draws. A finite search can miss feasible or better designs.

To include input variation in the search, add a `stress` field beside `space`
in `saveEngineeringProblem`. For example, for a length authored in millimetres,
this plan samples deviations of up to 0.2 mm in either direction.

```json
{
  "ranges": [{ "input": "<length ID>", "low": -0.2, "high": 0.2, "unit": "mm" }],
  "samples": 32,
  "seed": 17,
  "corners": true
}
```

Use distinct editable input IDs or earlier creation aliases, excluding study
constants. Bounds are finite additive deviations in **authored input units**.
They must increase and include zero. Omit `unit` to capture the current unit.
Use at least two draws and an integer seed from 0 through 4294967295. Each
draw varies the inputs independently and uniformly. The same deviations apply
to every design after the inputs and case overrides are assigned. Optional
`corners: true` also checks every combination of low and high deviations.

Run `design-space FILE --problem ID --adaptive 128 --stress` with a budget
within the saved problem's `stressMaximum`. Without the flag, use
`adaptiveMaximum` and the ordinary case evaluations. A stressed search counts
the baseline, draws and any corners per case per design, up to 100,000
evaluations and 1,000,000 values per category. Inspect `explorer.adaptive.stress`
for the plan used. Ranking uses the worst sampled value per goal. Read
`explorer.selected.stress` for the unperturbed design's `baselineScores` and
`baselinePass`, all-case `draws` and `corners` counts (passed, failed,
unresolved), and the `limiting` variation per goal. These counts describe
requirements independently of score filters. The separate `explorer.baseline`
still evaluates the current worksheet without deviations.

Match each case’s `goalVariations` and each check’s `variation` by `kind`
and `index` to `explorer.selected.witnesses`. Every cited draw or corner
lists its `offsets` as `input`, `delta` and `unit` in authored units.
Baseline means zero deviation and has no witness row.

Inspect `explorer.selected.neighbors` for sampled changes in a single input
that switch whether the design meets checks and goal limits in the current
case view. Rows give the variable `id`, base-unit `from` and `to`, and the
other sample's `index`, `pass` and `matches`. The search reports the nearest
observed switch per direction and variable. Reinspect it with `--index` and
the same budget and plan. No tolerance between samples is implied.

For each objective, `explorer.goals[].bestMatch` gives the leading match’s
index and score or null when no match exists. Inspect it with `--index`.

Page through `explorer.samples.items` in sample order. Read `origin` for how
a sample was proposed, `explorer.matches` for passing designs within the filters
and `explorer.frontier` for nondominated matches. Change the view using
`--index 4 --reference 1 --selection 1,4 --case all` with the same budget.
These zero-based sample indices belong only to this preview. Saved grid indices
stay untouched. Reinspect after changing the worksheet or problem.

Use `keepProblemDesign` with the problem ID, a new scenario name and the full
unrounded `explorer.selected.inputs` object keyed by variable ID in base units.
The staged worksheet must reproduce every input within bounds and pass the
requirements in all cases. Score filters affect inspection only. Saving creates
a scenario without switching the active design. Add `stress: true` to
`keepProblemDesign` to recheck the saved plan too. This requires a saved
plan and keeps the unperturbed assignments.

### Test changes to an adaptive search

```sh
manifold design-space study.manifold --problem "$id" --adaptive 128 --stress --improvements
```

This read-only screen uses every case and the saved goal limits, even in a
single-case view. `explorer.improvements.baselineMatches` counts original
samples satisfying all those conditions. When positive, `rows` is empty.
Otherwise the screen revisits promising samples, varying one input at a
time. It spends up to one additional search capacity. Read `designs` and
`evaluations` under `explorer.improvements` for this extra work. Check
`partial` for incomplete screening.

By default, `--expansion 0.1` permits a variable bound to move outward by up
to 10% of its span. With `--stress`, the screen can also reduce deviations.
Use `--expansion 0` to test only those reductions. Use `--improvement-inputs`
with one ID or comma-separated distinct IDs to restrict testing to specific
variables or active stress inputs.

Each row gives the `input`, `kind`, `fraction` and exact `before` and `after`
ranges. For `lowerBound` or `upperBound`, the fraction is relative to the
original variable span and the bounds use base units. For `low`, `high` or
`both`, each affected deviation shrinks toward zero by the given fraction of
its magnitude. Deviations use authored units.

The row reports the smallest successful fraction tested or the widest
tested change when none succeeded. Counts of `tested`, `matched` and
`unresolved` refer to that setting. A non-null `witness` gives the original
sample `index`, revised `inputs` in base units and all-case `scores`.
This evidence does not establish a minimum required change or a continuous
feasible range. Confirm the engineering assumption independently.

To keep a reviewed alternative, copy `explorer.problem.space`, `explorer.limits`
and any active `explorer.adaptive.stress`. Apply the row's `after` values to
the matching variable or deviation range. Keep the variable's step count,
omit explicit `samples` on an extended variable and clear `selected`,
`reference` and `selection`. Create a separate problem via
`saveEngineeringProblem` and use its alias with `keepProblemDesign` in the
same guarded batch. Use the exact `witness.inputs` and add `stress: true`
for a stressed run. Rerunning adaptive search can discover new combinations
and may follow a different sequence of samples.

### Probe a live design

With a saved problem, inspect `explorer.exploration` for bounds and cases.
Use `--live-options` or `--live FILE --discovery` to include override values,
related branches and source replay requests. See [branch operations](mcp.md#saved-discoveries).

The `problems[].discoveries` list in `design-space FILE` holds
[named discovery requests](mcp.md#saved-discoveries). To rerun one,
write its `live` object to a file and pass `--problem ID --live FILE --discovery`.
Review the entry's status before replaying it on the active scenario.
To retain a discovery's map, pin or source, copy its optional `view` field
when editing. See `capabilities` → `discovery.discoveryViewSchema`. To replay
the source request, use `view.parent.problem` and `view.parent.live`.
The source study's current settings apply.

Start directly from a worksheet input, equation, response plot or worksheet
model. Use its ID from `inspect` as the source. These queries work without
a grid and leave all saved studies and scenarios unchanged.

```sh
manifold design-space study.manifold --source "$source" --live-options
manifold design-space study.manifold --source "$source" --source-options bounds.json --live-options
manifold design-space study.manifold --source "$source" --source-options bounds.json --live trial.json
```

Inspect `explorer.inferredProblem.space` for variables, objectives, checks
and cases. The source ID belongs to the worksheet object. A plot with a
design space starts from that definition. Review `space.constants` for
inputs such as gravity or conversion factors that stay at worksheet values.
The optional `bounds.json` can change which inputs stay fixed, the bounds
of the remaining variables in base units and goal directions.

```json
{
  "fixed": ["<conversion factor ID>"],
  "ranges": [{ "id": "<input ID>", "low": 0.1, "high": 0.6 }],
  "modes": [{ "id": "<goal ID>", "mode": "min" }]
}
```

Omit `fixed` to keep inferred defaults. Supply a replacement list of
distinct driver IDs or `[]` to release every inferred constant. For an
authored plot study, `fixed` can only add to its saved constants. Leave at
least one variable and omit fixed IDs from `ranges`, `inputs` and `free`.
Choose `min` or `max` per goal. Use the same overrides during discovery
and evaluation. Copy the resulting `explorer.liveRequest` into `trial.json`.
Inferred trials have no saved stress plan. Use `stress: false` and a budget
up to `explorer.adaptiveMaximum`. To keep a result, use the
[atomic save and keep batch](mcp.md#live-design-trials) with `edit`.

For a saved problem, supply its own ID instead.

```sh
manifold design-space study.manifold --problem "$id" --live-options
manifold design-space study.manifold --problem "$id" --live trial.json
manifold design-space study.manifold --problem "$id" --live trial.json --discovery
```

Save just the first command’s `explorer.liveRequest` object as `trial.json`.
The suggested inputs come from the active worksheet, clamped to the bounds.
Review the selected objective, saved limits and stress flag. For example,
this request holds the first variable and resizes the second.

```json
{
  "inputs": { "<first variable ID>": 0.5, "<second variable ID>": 0.25 },
  "free": ["<second variable ID>"],
  "objective": "<goal ID>",
  "limits": { "<goal ID>": 0.1 },
  "stress": false,
  "budget": 64
}
```

- Supply every variable in base units. Listed `free` variables use their
  values as seeds. Set `free: []` to check a fixed design.
- Pick an objective ID and provide the complete trial `limits`. Use
  a floor for max, a ceiling for min and maximum absolute error for target.
  An empty object clears limits only for this trial.
- All named cases and the nominal case participate. Set `stress: true` for
  the saved deviation plan. Choose a positive design budget up to the
  problem’s `stressMaximum` with stress or `adaptiveMaximum` otherwise.
  Use these commands separately from grid, case and adaptive flags.

With either a problem or a source, add `--discovery` to `--live FILE` for
a bounded scan. Read `explorer.discovery.current`, `improvements`, `risks`
and `untested`. The scan varies study inputs, including held ones. Replay
a finding by copying its exact `inputs` into the request, setting `free: []`
and omitting the flag. See [discovery evidence](mcp.md#discover-improvements-and-risks)
for ranking, budget and interpretation.

For an inferred trial check `explorer.relatedStudies` for saved plans
sharing a goal. When `explorer.relatedPreview.live` is present, write
that object to a file and run `--problem` with `relatedPreview.problem`
and `--live` with the new file to evaluate the same point under the saved
plan. A `relatedPreview.issue` means the point could not be transferred.

Inspect `explorer.live.point.inputs`, `scores` in goal order, `cases`
and `pass` for the checks. `explorer.live.match` requires checks and trial
limits to pass. `evaluations` counts tested designs. An unsuccessful search
can miss feasible settings. For a comparison, pin the exact returned inputs
in a second request with `free: []`. Vary the held coordinates to probe
other parts of the map. Keep a reviewed passing design using
`keepProblemDesign` with the problem ID, exact returned inputs, a new name
and the same stress flag. This rechecks requirements. Trial limits remain
temporary and require a separate problem edit to persist.

### Find inputs missing from an adaptive search

```sh
manifold design-space study.manifold --problem "$id" --adaptive 128 --stress --levers
```

Use a problem with at least one goal limit. Include `--stress` for the saved
deviations. This read-only scan adds one input at a time while allowing
the original variables to move within their bounds. It tests the same
requirements, cases, limits and active stress plan throughout.

`explorer.levers.rows` covers editable inputs that drive goals or checks.
The scan excludes existing variables, locked constants, grid uncertainty
axes and inputs overridden by a named case. Review whether each proposed
input is physically controllable. For example, an assumed battery property
may require new hardware or measurements.

By default the scan varies each input by ±10% of its authored magnitude,
using one authored unit as the scale at zero. To override this, pass
`--lever-options FILE` with a JSON object. All fields are optional.

```json
{
  "inputs": ["<input ID>"],
  "fraction": 0.05,
  "ranges": [{ "input": "<input ID>", "low": 0.019, "high": 0.023 }]
}
```

`inputs` restricts the scan to distinct eligible IDs. Each `ranges` entry
overrides the positive `fraction` for one selected ID. Bounds use base units,
must increase and must include the current value. An explicit range alone
does not restrict the scan to that input.

- Compare `baseline`, the strongest original sample, with each row's
  `best` reading. The ranking considers checks and goal limits, then the
  smallest normalized margin across limited goals.
- `reset` restores just the added input to its worksheet value while keeping
  the other settings from `best`. Its `inputs` map omits the restored ID.
  If this loses the match, the added change mattered for that candidate.
- `nearest` is the closest **tested** matching value of the new input to
  `current`, with other variables allowed to change. It can differ from
  `best`. A missing match does not establish infeasibility.
- Inspect `scores`, `worstCases` and `limiting` in goal order. Check
  `match` for all requirements and limits. Review `unresolved` in each row
  and `designs`, `evaluations` and `partial` for the additional search.

To keep a reviewed match, copy `explorer.problem.space`, append
`{id: row.input, low: row.low, high: row.high, steps: 3}` to `variables`
and omit `selected`, `reference`, `selection`, `dimensions` and `focus`.
The headless helper `expandLever(space, row)` makes this copy. Use
`saveEngineeringProblem` with a new name, the original limits and the
tested stress plan. In the same guarded batch, use the new problem's alias
in `keepProblemDesign` with the matching reading's exact `inputs`. Include
`stress: true` when the scan used stress.

### Plot studies

Run `design-space FILE --plot ID` for the plot's `suggested` settings and `results`.
Results are null until you save a search. Plot choices and suggestions are starting
points. Review every range and requirement.

For example, this batch builds a worksheet, a response plot and a two-variable search.
Replace the document ID with the one reported by `create` for an empty workspace.

```json
{
  "expectedDocumentId": "<document ID>",
  "edits": [
    { "operation": "createEquation", "as": "x", "text": "x = 20 mm" },
    { "operation": "createEquation", "as": "y", "text": "y = 20 mm" },
    { "operation": "createEquation", "as": "gap", "text": "gap = 5 mm" },
    { "operation": "createEquation", "as": "area", "text": "area = x*y" },
    { "operation": "createEquation", "text": "span = x + y + gap" },
    { "operation": "createEquation", "as": "limit", "text": "span <= 46 mm" },
    { "operation": "createEquation", "as": "min", "text": "y >= 15 mm" },
    { "operation": "createPlot", "input": "$x", "output": "$area", "as": "plot" },
    {
      "operation": "setDesignSpace",
      "plot": "$plot",
      "space": {
        "variables": [
          { "id": "$x", "low": 0.01, "high": 0.03, "steps": 3 },
          { "id": "$y", "low": 0.01, "high": 0.03, "steps": 3 }
        ],
        "requirements": ["$limit", "$min"],
        "objective": { "id": "$area", "mode": "max" },
        "cases": [{ "name": "Wide", "inputs": { "$gap": 0.01 } }]
      }
    }
  ]
}
```

Use base units for bounds, input values, overrides and targets. An input's `unit` is
its display label. Convert a displayed value with `base = displayed * scale + offset`.
Omit `dimensions` on initial setup so Manifold records unit compatibility. Preserve
the returned dimensions when editing bounds for those same sources. If the sources
or dimensions change, review the new units before requesting fresh dimensions.
Setting `space` to null removes only the search and preserves other plot investigations.

The first variable advances fastest. Each range includes both ends. The named cases
override fixed inputs independently of the nominal design. Ranking requires a resolved
objective and passing selected checks in every case. Empty `requirements` means no
checks. Modes `min` and `max` rank the worst case. Mode `target` requires a numeric
`target` and minimizes the largest absolute error. Read `results.summary`, `cases`,
`failures` and `sensitivity` before choosing a point. `items` is in grid order and
`ranked` in score order. Both use `--offset` (zero-based) and `--limit` (1–100,
default 25) with separate `pagination` and `rankedPagination` fields.

For trade-offs, keep the primary `objective` and add optional `objectives`
using the same shape and distinct output IDs. For example, minimize `$x`
alongside area maximization with `"objectives": [{"id":"$x","mode":"min"}]`.
Point `scores` and `worstCases` and case `values` include the primary goal
first. `frontier` and `frontierPagination` cover all-case nondominated points.
The `caseFrontiers` array for multi-goal, multi-case studies contains paged
single-case scores and indices with a separate `passesAll` verdict.
`best` prioritizes the first objective, then later ones in order.

To reproduce a chart selection, use these optional fields in `space`.

| Field | Meaning |
| --- | --- |
| `focus` | `{"view":"map","caseIndex":0}` shows nominal. Choose `map`, `overview`, `tradeoffs` or `linked` (both charts). Trade-offs and linked views require multiple goals. Named cases start at 1. Omit `caseIndex` for all cases. On `map` or `linked`, set `check` to an ID in `requirements` to show its signed margin. |
| `selected` | The probe B, a zero-based grid index. |
| `reference` | Grid index A. Omit it to clear the comparison. |
| `selection` | Distinct grid indices in a brushed group, independent of B. Omit or use an empty array to clear. |

Preview a saved study without changing its settings or creating a candidate.
For example, run `design-space FILE --plot ID --index 4 --case 0` to inspect
the fifth grid point under nominal assumptions. Either flag works alone.
The held point is the saved `selected` index or the first ranked point,
falling back to index 0 when none qualify. `--case` accepts `0` for nominal,
the one-based number of a named case or `all`. It defaults to the saved
case focus. An unknown case or grid index is rejected.

- `results.probe` reports `heldIndex`, preview `index`, `caseIndex` and
  the point's `pass` in that scope. Its `summary` and `selection` count
  passing, failing and unresolved points in the same scope. The latter
  is null without a brushed group.
- `probe.vsHeld` compares the preview to the held point, or is null if
  they coincide. `results.comparison` continues to compare against A.
  The preview index drives `selected`, diagnosis, uncertainty and refinement
  suggestions. Read `selected.cases[].checks` for each signed margin.
- With `focus.check`, read `probe.check` for the point and `items[].check`
  for a page of the map. All-case scope uses the smallest margin for that
  requirement, giving unresolved checks priority.
- `results.summary`, `results.selection`, `selected.pass` and ranking always
  cover all cases. Changing the scope cannot qualify a failing point.

Read `results.comparison` for signed B minus A differences and per-case
verdicts. `results.selection` includes ranges, counts and candidate indices.
Both use the complete set of cases regardless of chart focus. Inspect
`results.diagnosis` for blockers, unresolved checks and the nearest other
passing design. Without passing points it can return a sampled `conflict`
or a `nearMiss`. These are explanations of the evaluated grid. See the
[guide](../guides/design-space.md#explore-without-leaving-the-chart) for distances
and shortfall scoring. To try a fixed input on a separate candidate, append
a named case with that override and inspect the resulting search.

Read `refinements.adaptive` or `refinements.local` and copy its
`variables`, remapped `selected`, and any returned `reference` and `selection`
into the existing space. Check the
new `total` before submitting `setDesignSpace`. Null means no split is
available. Inspect again before keeping a point. Explicit `variables[].samples`
must have `steps` strictly increasing base values from `low` through `high`.
Omit this field to restore uniform spacing.

For selected-point uncertainty, add a block such as
`"uncertainty":{"ranges":[{"id":"$gap","low":0.002,"high":0.01}],"samples":128,"seed":1}`.
Use distinct fixed inputs, 2–10,000 draws and an unsigned 32-bit seed.
Read `results.uncertainty` for the evaluated index, pass, fail and unresolved
counts, per-check failures and per-output percentiles. Without a selection
the focus is the primary winner or point zero when none qualify. The
[study guide](../guides/design-space.md) explains sampling and budgets.

The example's only point that fits both cases has x = 10 mm and y = 20 mm.
Read `results.best` for its full checks. To examine another point, include its
zero-based grid `index` as `space.selected` in the saved settings and inspect
`results.selected`. For a new scenario, submit `keepDesignPoint` with `plot` set to
the discovered plot ID, `index` set to the point's grid index (3 here), and a unique
`name`. Manifold checks the same point again against the staged worksheet, then saves
its variable assignments without switching scenarios. Case overrides stay in the study.

Add optional `constants` to the space to exclude fixed input IDs from
case overrides and variables. Use `pinDesignSpace` with a plot ID or
creation alias and optional `readings` array of worksheet IDs for a linked
view. The new view accepts a position and creation alias. Discover these
panels in `designViews` and review them in `diff`.

To place a saved problem directly on the worksheet, use
[`createLiveView` with a search panel](mcp.md#canvas-search-panels).
Use `source` for the problem ID and `entry` for a discovery in that
problem. Each accepts a creation alias from earlier in the same batch.
Omit `entry` to follow worksheet inputs. Read `design-space FILE` for
`designViews` and `problems[].discoveries`. Use `--problem ID --live-options`
to get the current seed, or put the discovery’s `live` in a file and use
`--problem ID --live FILE --discovery` to recompute it. Review stale
entries first. Use `worksheet FILE` for all `liveViews`, including the
selection, and `setLiveView` to replace the complete configuration.

Use [`branchSearch`](mcp.md#canvas-search-panels) to place a separate
study next to a saved search. Provide its region `id`, local `panel` ID
and a new `name`. Supply a complete `live` request for a different trial or
`space` for different assumptions. Inspect the resulting `designViews`
and the discovery's `view.parent` before comparing designs.

A search is a live worksheet projection. Reopen and inspect the saved file to see the
current results. Grid coverage cannot establish global optimality, continuous feasibility
or engineering safety. This operation creates no execution receipt.

## Unified studies, System DSL and CI checks

### Unified `study` and Bode frequency response

`study FILE [--request JSON_FILE]` executes one or more composable read-only analyses in a
single invocation (`gates`, `levers`, `solve`, `closures`, `pareto`, `yield`, `bom`,
`variants`, `bode`, `acausal`, `uncertainty`, `rbdo`, `radar`, `topologies`, `assimilate`,
`conservation`, `consistency`, `critique` and `flip`) across active worksheet equations, 2D blueprint clearances,
transient ODE limits, and operating corners. Without `--request`, it defaults to
`{"gates": true}`. Targets accept opaque IDs as well as semantic `@symbol` and
`@subsystem.symbol` references.

First-principles composable study modes:

| Mode | Purpose |
| --- | --- |
| `acausal` | Invert worksheet equations in any direction with zero rewrites via Dulmage-Mendelsohn DOF analysis, Tarjan BLT block decomposition, symbolic SI dimensional inference, damped Newton-Raphson, and implicit sensitivities (`pinned`, optional `unpin`, `initialGuesses`). |
| `uncertainty` | Propagate input tolerances (`normal`, `uniform`, `interval`) via dual-number autodiff FOSM + affine-arithmetic worst-case intervals across worksheet, 2D blueprint, and transient ODE gates, returning variance breakdowns, Cpk, and yield. |
| `rbdo` | Reliability-based design optimization over reliability-shifted margins (`margin - z_target * sigma >= 0`) with an optional objective and independent deterministic Monte Carlo verification. |
| `radar` | Shadow-price breakthrough radar computing KKT Lagrange multipliers on active constraints and Envelope-Theorem / finite-perturbation technology-lever sensitivities for a target `objective` and `objectiveMode`. |
| `topologies` | Multi-slot grammar architecture synthesis enforcing `requires`/`excludes` compatibility rules, optimizing continuous sizing per topology, and extracting the global Pareto frontier and regime crossover intervals. |
| `assimilate` | Live Bayesian MAP parameter assimilation and Laplace 95% credible intervals from inline bench observations or imported CSV datasets, paired with Rao-score structural discrepancy / missing-physics detection. |
| `conservation` | Compile and solve typed multi-domain bond-graph / MNA conservation networks (`thermal`, `electrical`, `mechanical`, `rotational`, `fluid`) with optional spatial-proximity thermal auto-coupling, clearance checks, and synthesized v3 equations. |

#### Model critique

A solver exploits whatever a model leaves out. `critique` looks for the traces that
omissions leave in the model. It runs with every `solve`, at the proposed design, unless
the request sets `"critique": false`. Request it alone with `{"critique": true}` or
`{"critique": {"thinMargin": 0.05, "allScenarios": false}}`.

| Finding | Meaning |
| --- | --- |
| `one-sided-decision` | Moving a decision one way improves gates and worsens none anywhere in its range. Its real cost is missing. |
| `inert-decision` | A decision affects no gate. |
| `open-loop` | A mass, force, energy or power grows with an input of the same kind, but nothing uses it. |
| `outside-bounds` | A value is outside its declared range. |
| `corner-specific-decision` | A corner sets its own value for a decision, so design changes do not reach it. |
| `inert-corner` | A corner gives the same result as the original on every gate. |
| `external-result-missing` | An external node has no result for the present inputs. |
| `substituted-tool` | A result came from a stand-in for the intended tool. |
| `thin-margin` | A gate passes with less than `thinMargin` relative margin (default 2%). |
| `at-bound`, `roles-missing` | Information: a bound sets the value, or no input is marked as a decision. |

Each finding has a `target`, `summary` and `suggestion`. `ok` is false when any warning
exists. Findings are questions to resolve, not proof of a fault. An empty report does not
establish physical validity. Decisions come from `@role(decision)` plus any input the
solver changed. At most 24 are probed, one at a time; `skippedDecisions` counts the rest.

#### Decision flip

`flip` asks how wrong one assumption must be to reverse the verdict. It needs no list of
missing physics: an error in an equation's result stands for anything the equation leaves
out.

```json
{ "solve": true, "flip": { "ranges": { "@p_loss": [40, 60] } } }
```

- It moves each input that is not a decision, and the result of each equation, one at a
  time. It stops at the first change from pass to fail, or from fail to pass.
- With `solve` in the same request it judges the solver's proposal. `design` says which.
- Each assumption has `up` and `down` flips with SI `value` and `delta`, `changePct`,
  display text, and the first `gate` and `scenario` to change.
- `ranges` states what is plausible, in SI units. An input's `@bounds` count as its range,
  except for a decision. `verdict` is then `could-flip` or `holds`. Without a range it is
  `no-stated-range`, and the distance is yours to judge.
- `untested` and `insensitive` list the rest. Do not read an absent name as safe.
- Options: `maxFactor` (default 3), `limit` (default 12), `includeDecisions`,
  `allScenarios`, `includeGeometry` and `includeTransient`.

These are distances, not probabilities. Errors that act together can flip a result sooner.
The scan can miss a narrow region that flips and then recovers between its steps.

#### Yield and operating corners

A corner keeps its own value for an input it sets, during trials and after an edit. In
`yield`, use `sigmaPct` alone to scatter every eligible input, or list `distributions`:

```json
{ "yield": { "sigmaPct": 3, "samples": 2000, "seed": 1 } }
```

With `sigmaPct`, inputs set by a corner, closure guesses, constants and zero values stay
fixed. `heldFixed` lists them and any inputs over the 32-input limit. If you list a
corner-set input with a sigma, it scatters around each corner's own value. A distribution
with only `low` and `high` applies to the original and leaves that corner value fixed.

For transfer-function frequency response and stability margins, pass a `bode` block in
the study request:

```json
{
  "bode": {
    "numerator": [1],
    "denominator": [1e-6, 1.4e-3, 1],
    "fMinHz": 1,
    "fMaxHz": 10000,
    "points": 200
  }
}
```

`bode` sweeps logarithmically from `fMinHz` to `fMaxHz` (`points` 2–2000) and reports
magnitude (dB), phase (deg), DC gain, crossover frequencies, and gain/phase margins.

### Multi-domain `.msys` System DSL and live watch

`dsl` converts between native `.manifold` workspaces and canonical, Git-diffable `.msys`
text covering worksheet inputs, equations, v3 `fn ...` user-defined functions, checks,
notes, `subsystem` / `variant`, `corner`, `closure`, and multi-domain blocks:

- `blueprint`: parametric 2D envelopes, shapes, drag bindings, and clearance checks.
- `ode`: multi-phase transient state-space models, couplings, limits, and scalar exports.
- `catalog`: embedded hardware datasheet CSV tables.
- `bom`: discrete catalog × continuous sizing synthesizer configurations.
- `external`: reactive external compute node bindings (`adapterId`, `adapterVersion`,
  input/output bindings, options, and cached receipt metadata; execution remains opt-in).

Use `dsl FILE --export [--include-ids] [--include-layout]` to export, `dsl --from-dsl FILE --output FILE`
to compile a fresh native workspace, or `dsl FILE --patch FILE --output FILE` to patch an
existing workspace atomically by symbol/block name while preserving unaffected regions and views.

For live bidirectional sync between a local `.msys` file and the browser canvas, start the
local canvas server with the opt-in `--watch-dsl` flag (or `MANIFOLD_WATCH_DSL`):

```sh
python3 apps/canvas/server.py --watch-dsl path/to/system.msys
```

`dsl --export` also returns `omitted`: content that DSL text cannot carry, such as plots,
drawings, saved problems and external results. Check it before you rebuild a workspace
from text. Patching an existing file leaves that content in place.

#### Missions

`mission` describes an energy-store mission by segments. Use `ode` for general states.

```text
mission delivery "Delivery Flight" {
  energy battery
  mass @m_gross
  payload @m_payload
  capacity @e_pack
  hover_power @p_hover
  cruise_power @p_cruise
  cruise_speed @v_cruise
  min_soc 15
  segment s1 "Takeoff" hover duration 60
  segment s2 "Outbound" cruise distance 14000
  segment s3 "Drop" drop duration 20
}
```

- `energy` is `battery`, `fuel` or `hybrid`.
- `mass`, `capacity` and `fuel` take a reference, a number (kg, Wh, kg) or one of each.
  The number is used if the reference is unresolved.
- These take a number: `fuel_lhv` (Wh/kg), `fuel_eta`, `nominal_voltage` and `min_voltage`
  (V), `internal_resistance` (ohm), `min_soc` (%), `ambient_temp` and `max_temp` (°C),
  `motor_eta`, `motor_thermal_mass` (J/K) and `motor_cooling` (W/K).
- A segment is `hover`, `climb`, `cruise`, `drop`, `return` or `loiter`. It takes `duration`
  (s), `distance` (m), `speed` (m/s), `power` (W or a reference), `power_scale`, `drop`
  (kg) and `cooling`. A `drop` segment without `drop` releases the `payload` reference.

### Canvas operations on files

`edit` accepts the live canvas's operations as well as worksheet operations, in one atomic
batch. Examples are `placeObjects`, `deleteObjects`, `saveScenario`, `setResultDisplayUnit`,
`instantiatePhysicsBlock` and `createDrawing`. They use the same schemas and rules as a live
canvas. IDs accept `$alias` and `@symbol`.

```json
{
  "expectedDocumentId": "<document ID>",
  "edits": [
    { "operation": "createEquation", "as": "i", "text": "i = v / r" },
    {
      "operation": "placeObjects",
      "placements": [{ "id": "$i", "at": { "x": 400, "y": 80 } }]
    }
  ]
}
```

A scenario from `saveScenario` is an alternative: it keeps its own copy of every input, so
later design changes do not reach it. For an operating corner of the same design, pass
`"inherit": true`. The corner then stores only its own inputs and follows Original for the
rest, like a DSL `corner`. `inheritScenario` converts a saved scenario. Solvers and yield
respect this: a change to Original does not move a value that a scenario holds itself.

Run `capabilities --topic canvas` for the operation list and `capabilities --operation NAME`
for a schema. Use `canvas FILE` with `{"deletionIds": ["<ID>"]}` to check a deletion first.
`extractIndexedCsv` and `indexedCsv` queries read stored large files through a running
canvas, so use MCP for those. In TypeScript, import `editCanvasWorkspace`,
`inspectCanvasWorkspace` and `canvasAgentCapabilities` from `manifold-canvas/agent-canvas`.

### Python models

`check-model` gives a plain Python function the worksheet's checks: gates, operating corners,
critique, flip and yield. The model stays in Python. A function describes itself when every
input has a number as its default:

```python
def evaluate(force: "N" = 40, width: "mm [5, 20]" = 10) -> {"stress": "MPa <= 200"}:
    return {"stress": 6 * force * 0.12 / (width * 1e-3 * 0.004**2) / 1e6}
```

An input takes a unit and an optional `[low, high]` range, which marks it as a design decision.
A result takes a unit and optional `<=` and `>=` limits. Without a return annotation, the
results are the keys of the returned dict. Then run `check-model bracket.py`, with
`--function NAME` if the file has several models. Reading the signature does not run the file.

To state roles or operating corners, write a declaration file instead:

```json
{
  "manifoldModel": 1,
  "name": "Bracket",
  "python": { "file": "bracket.py", "function": "evaluate" },
  "inputs": {
    "force": { "value": 40, "unit": "N", "role": "requirement" },
    "width": { "value": 10, "unit": "mm", "role": "decision", "range": [5, 20] }
  },
  "gates": [{ "output": "stress", "max": 200, "unit": "MPa" }],
  "corners": { "gust": { "label": "Gust", "inputs": { "force": 60 } } }
}
```

```python
def evaluate(x, track):
    moment = track("moment", x["force"] * 0.12)
    return {"stress": 6 * moment / (x["width"] * 1e-3 * 0.004**2) / 1e6}
```

- The function takes named inputs, or one dict of inputs, in the declared units. It returns a
  dict of numbers.
- Results that are not single numbers are ignored here; the canvas shows them.
- `track(name, value)` is optional. It records an intermediate result and lets `flip` test an
  error in it. Use the value it returns.
- `role` and `range` mean the same as `@role` and `@bounds`. A `range` on an input that is not
  a decision states what is plausible.
- A gate has `max`, `min` or both. A corner lists only the inputs it changes.

Without approval, the command validates and prints the declaration. It runs nothing. After
you review the Python file, run it:

```sh
node apps/canvas/tools/manifold.mjs check-model bracket.model.json --allow-execution \
  --yield-sigma 3 --min-yield 95 --format markdown
```

**This runs the file with your permissions. It is not a sandbox.** MCP does not expose it.

- An exception, or a missing or non-finite output, makes the gate unresolved. It never passes.
- The design is evaluated again at the end. Different results fail the check as
  `not-repeatable`.
- `notRun` lists what was not checked. Units inside the function and open loops are always
  there, because Manifold sees only the numbers that go in and out.
- `--python PATH` selects an interpreter, such as one in a virtual environment.
  `--timeout-ms` limits each batch (default 60,000). `--max-evaluations` limits function runs
  (default 20,000); analyses that need more are listed in `notRun`.
- Exit codes: 0 pass, 3 fail, 4 the model could not run, 2 invalid declaration.

See the [Python inverter](../examples/python-inverter/inverter.py) and its
[declaration](../examples/python-inverter/inverter.model.json).

A workspace that contains Python blocks can use them in `study` and `ci-check`. Add
`--models FOLDER --allow-execution` after the user approves the code. The solver and the other
analyses then call the function directly. Without it, the blocks' checks are unresolved unless
they hold a stored result for the present inputs.

To see and change the same model on a canvas, use a
[Python block](../guides/canvas.md#use-a-python-model). An agent adds one with the
`addPythonModel` edit operation; read `capabilities --topic canvas.pythonModel`.

### External compute nodes

`external FILE` lists each node with its adapter, bindings and state: `uncomputed`,
`current`, `stale` or `unresolved`. It never runs an adapter. After a person approves
execution, run:

```sh
node apps/canvas/tools/manifold.mjs external system.manifold --allow-execution --output next.manifold
```

Upstream nodes run first, once for each operating corner with different inputs. Results
that match the present inputs and tool build are skipped unless you name a node with
`--node`. A failed run stores nothing, and the command exits 4. Built-in adapters are
available. For Python blocks, add `--models FOLDER` with the folder that holds their code, and
optionally `--python PATH`.

A value set by an external tool counts only while a stored result matches its exact inputs.
Otherwise the value, and every check, panel or network that uses it, is **unresolved**.
Gates report `unresolved: true` and do not pass, `ci-check` fails, and yield counts the
sample as a failure. The number typed in the worksheet is a placeholder and is never used.
Solvers cannot vary an input that feeds a tool; use `multi-fidelity` for that.

`backend` names the implementation that ran. `substituted` explains why a stand-in was used,
for example closed-form formulas when CadQuery is absent, and critique reports it. An
explicit request such as `use_ngspice` fails if the tool cannot run.

 Adapters that need the Python worker require a repository
checkout. On a live canvas, a person runs nodes with **Run Adapter**; MCP does not expose it.

### Engineering CI gate (`ci-check`)

`ci-check` verifies a `.manifold` archive or `.msys` DSL file in CI pipelines without
mutating the input or running implicit external executors:

```sh
node apps/canvas/tools/manifold.mjs ci-check system.msys \
  --min-yield 95 --yield-sigma 2 --yield-samples 200 --yield-seed 42 \
  --report ci-report.md --format json
```

- Evaluates admission/validation status and all multi-domain gates (worksheet checks,
  2D blueprint clearances, transient ODE limits, and operating corners).
- When `--min-yield PCT` is supplied, runs seeded Monte Carlo yield verification
  (`--yield-sigma`, `--yield-samples`, `--yield-seed`) and enforces the threshold.
  Inputs set by an operating corner stay at that corner's value.
- Lists [model critique](#model-critique) findings in the JSON and Markdown reports. They
  do not change the exit code.
- `--format json` (default) writes structured JSON to stdout; `--format markdown` writes
  a PR-ready Markdown summary. `--report FILE` writes the Markdown report using the same
  non-overwriting publication guarantees as `--output`.
- Exits `0` when all gates, validation, and optional yield checks pass; exits `3` on failure.

## Comparison and validation

`diff` compares public semantic snapshots: changed source, positions, quantities, constraints,
input bindings/defaults, output values, request outcome/currency, response plot sources
and study settings, and scenario assignments. Comparing files does not run searches. It ignores revision-only
projection provenance and object key order. It is not an exhaustive native-archive diff: ink,
datasets, analysis definitions, and other undiscovered schemas are outside this initial report.
`sameDocument` indicates whether the files share a stable document identity; unrelated files
can be compared, but their IDs should not be interpreted as corresponding entities.

`validate` means the file has passed native admission and reports content issues. `admitted`
is distinct from `clean`. Clean requires no worksheet diagnostics, failed constraints,
unresolved model inputs, or non-current discoverable computation requests. An uncomputed
model is therefore admitted but not clean. Without `--strict`, issues are a successful report;
with it, issues cause exit 3. An invalid file fails admission instead. Validation is not a
physical-safety assessment, exhaustive validation of every schema, or an instruction to compute.

## Computation

`--timeout-ms` is an integer from 1 to 2147483647; its default is 60000.

Only `compute` starts a job. It selects a discovered scalar model request and uses the installed
native methods. Sampling/network executors and arbitrary code execution are not available in
this CLI. The default timeout is 60 seconds; SIGINT/SIGTERM request cancellation. Timeout or
interruption during execution does not publish an output. Deadlines use timers and a
monotonic completion check; synchronous native work cannot be preempted mid-call, but an
over-deadline result is not published. Use an external process limit when a hard wall-clock
termination boundary is required. In-process cancellation is advisory, so hosts must not
equate requesting cancellation with successful numerical execution.

A retained receipt can contain a failed outcome. The CLI checks both completion status and
receipt outcome before reporting exit 0. A completed non-successful computation exits 4 and
still saves the candidate archive when export succeeds, preserving available failure evidence.
Receipts do not certify physical validity. Reopen the returned native file in the canvas for
review and visual explanation. Writing a separate candidate does not change the source file
or a canvas following it.

## File safety and errors

- Output paths must not exist, including symlinks. There is no `--force` or in-place mode.
- Complete bytes are written to a private temporary file, synced, and published via an
  exclusive hard link in the destination directory. Failed publication never replaces a target.
  The destination filesystem must support hard links; directory creation belongs to the caller.
- Before publication, input archive/edit-file bytes are reread; a detected change rejects as
  `STALE_FILE`. This is not a cross-process file lock or a guarantee that inputs remain unchanged
  afterward. Keeping candidates separate avoids losing other writers' work.
- Read-only operations and edits never implicitly execute. Opening/importing never runs code
  from a file. No automatic network connection, local browser storage, or background service.
- Errors expose [stable headless codes](headless-api.md#discovery-and-errors) or CLI codes (`INVALID_ARGUMENT`, `INVALID_JSON`,
  `OUTPUT_EXISTS`, `STALE_FILE`, `FILE_TOO_LARGE`, `TIMEOUT`, `INTERRUPTED`); filesystem errors retain Node's code.
  Use codes/statuses, not English message matching. On stale work, reinspect and review rather
  than blindly replaying an edit against the new revision.
- Workspace and edit-batch input reads are capped at 128 MiB, including growth after the
  initial size check. `FILE_TOO_LARGE` exits 2; an oversized input during publication's
  stale-input recheck reports `STALE_FILE` instead. See the [file format reference](manifold-format.md).

| Exit | Meaning |
| --- | --- |
| 0 | Successful operation/report; inspect reported statuses. |
| 2 | Invalid arguments, JSON payload, workspace, or rejected domain operation. |
| 3 | `validate --strict` found issues, or `ci-check` failed gates/yield. |
| 4 | Computation did not retain a successful outcome. |
| 5 | Filesystem/publication failure. |
| 6 | Stale document or detected input-file change. |
| 124 | Computation timeout; no output published. |
| 130 | Interrupted operation; no output published before the publication boundary. |

## TypeScript and verification

The transport-free helpers behind this CLI are documented in the
[headless and agent API reference](headless-api.md#agent-json-helpers).
For focused contract tests and broader repository checks, see the
[development guide](../development/README.md#checks).
