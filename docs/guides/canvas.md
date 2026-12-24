# Using the Manifold canvas

Manifold is a freeform canvas for equations, notes, CSV measurements, plots, alternatives,
models and diagrams. It is an early prototype with bounded arithmetic and Python sampling.
An optional local Pi assistant can inspect work and propose reviewed edits.

## Start the canvas

Requires Python 3.11+, Node 22.18+ and npm. From the repository root:

```sh
make setup
make canvas
```

Open [the canvas](http://127.0.0.1:58310/). The server binds to localhost.
For the equivalent commands without Make and frontend development, see the
[development guide](../development/README.md#setup-and-local-development).

## First calculation: check heater power

Does an 8 Ω resistive heater stay within a 24 W limit at 12 V?
Build the worksheet below, or drop [heater.manifold](heater.manifold) onto
an empty canvas to start with the equations and response plot already in place.

1. With **Select / Edit** active, click blank canvas near the top.
2. Type these lines one at a time. Press **Enter** after each line, including
   the last, then **Escape** to close the empty writer.

   ```text
   supply = 12 V
   resistance = 8 ohm
   current = supply / resistance
   power = supply * current
   power <= 24 W
   ```

3. Check the results: **1.5 A** and **18 W**. The last line tests the limit
   rather than defining a value. It shows **Satisfied**.
4. Double-click the `supply` equation, replace its text with `supply = 16 V`,
   then press **Enter** and **Escape**. Current rises to **2 A** and power to
   **32 W**. The same limit now shows **Not satisfied**.

To try the change without saving it, undo the edit and [vary the input](#adjust-a-value-or-explore-alternatives).
Next, [map which combinations of voltage and resistance meet the limit](surface-study.md).

## Ask a question and check the answer

On an empty page, type what you are trying to decide and press **Enter**. The agent builds the
equations and an answer page. This needs a model provider in the
[assistant settings](#ask-the-canvas-assistant-experimental). To see a finished page without
one, open the example **Remote weather station**.

The **Answer** page shows:

- **The answer,** with live values. Select a value to see how it is worked out.
- **What you can choose.** Each option says whether it works, and what it fails.
- **What it depends on.** Each slider is green where the answer still works and striped where it
  does not. The assumption closest to changing the answer comes first. **Estimate** marks a
  number that the agent supplied; **You said** marks yours.
- **What must be true,** with the distance to each limit.
- **Before you rely on this,** which lists what to verify.

Moving anything is a trial. **Keep** saves it as one Undo step, and **Put back** drops it. An
answer from the agent is added only when you choose **Use this answer**.

**Working** shows the equations. The page holds no numbers of its own, so it always agrees with
them. The checks cover what the page states. They do not show that the equations or the
estimates are right, and two runs of an agent can make different estimates.

## Find a workflow

- [Write equations](#equations-and-data), [use scientific math and units](#scientific-scalar-math) or [trace a result](#trace-worksheet-values).
- [Import and chart CSV data](#import-and-chart-csv-data) or [compose a live view](#compose-a-live-view).
- [Vary inputs and compare alternatives](#adjust-a-value-or-explore-alternatives) or [find an input from a desired output](#find-an-input-from-a-desired-output).
- [Draw diagrams](#drawing-and-diagrams), [build reusable models](#author-reusable-models) or [compare architectures](#compare-architectures).
- [Save and share work](#save-open-and-share), [find keyboard shortcuts](#commands-and-keyboard-shortcuts) or [ask the canvas assistant](#ask-the-canvas-assistant-experimental).

## Equations and data

While you type an equation, the preview shows the typeset expression and its result
or check status. Errors appear beside that draft, with a column number when the
editor can locate the problem. The rest of the worksheet still uses the committed
value. You can keep editing the original source.

After defining `length_a = 3 m`, try `length_b = leng`. Suggestions show resolved
variables with their descriptions and current readings. Use ↑/↓ and **Tab** or
click to insert one. Continue with ` + 5 ` (including the space): the editor
offers length units. It can narrow suggestions for a simple sum, difference or
limit, but does not assume the units of a product from the variable name.
Type a unit prefix to narrow the list. Enter continues writing without accepting
an automatic suggestion; Tab resumes normal value navigation when the token is
complete. Explicit **@** references still accept Enter or Tab.

With the default **Select / Edit** pointer, click blank canvas to place the writer, or
start typing on the focused canvas.
**Insert → Equation or note** opens the same writer in free space and returns
the pointer to **Select / Edit**. **Insert** also offers **Import CSV…** and
**External reference…**. You can open the menu, Tab to an action and press
Enter, or use Escape to close it. Inactive drawing tools use compact icons
with names available on hover.

The menu invokes existing commands. Agents can use `createEquation` and
`createNote` directly. File picking stays with the user. External reference
entry is currently manual, since the agent edit schema has no reference
command.

The inline source field grows with your text instead of opening a
fixed-width panel. Enter continues below, Escape finishes, Shift+Enter adds a line and `@`
offers references. Arithmetic such as `1+1` evaluates without a variable name.
Single-click an equation or note to select it; double-click or press Enter to edit.
Unresolved expressions remain editable. Mathematical source-range selection, Alt-click term
inspection and dedicated number-exploration controls retain their own gestures.

Equations display as typeset mathematics after editing: `sqrt(...)` becomes a radical,
`abs(...)` uses absolute-value bars, `exp(...)` displays as an exponential, and `log10(...)`
uses a subscripted base. Fractions, powers and grouped expressions preserve their mathematical
meaning. Keep typing the same plain-text source; double-click the formatted equation to edit
it. A bundled math font keeps symbols consistent without a font service or local font install.

Type `sigma`, `tau` or `Delta` to display σ, τ or Δ. The first underscore starts a subscript:
`sigma_tau` shows σ with τ below it, and `Delta_T` shows Δ with T below it. Only exact,
case-sensitive components change: `delta` shows δ, but `DeltaT` stays as typed. Further
underscores stay visible so `x_a_b` and `x_ab` look different. Use the original names in
references and edits. This formatting creates no aliases and does not change units.

Tall expressions grow their rows, and results wrap below long equations instead of crowding them.
Notes remain plain text; this is equation formatting, not a LaTeX editor for prose.

### Import and chart CSV data

Use **Import CSV** or drop a CSV onto the canvas. Measurements retain their source;
connections to mathematical quantities require explicit review. Plot responses and
compare alternatives through the existing quantities. The command palette opens
with Ctrl/Cmd+K.

For large files, Manifold displays a **Local** table. You can also choose
**File → Link CSV** to use this mode for any CSV. Watch progress or cancel
while the file loads. Scroll in either direction, jump to a row, or choose
**Chart** to plot two columns and zoom into a range of records. **Show row**
takes you to the original measurement.

Choose **Analyze** to calculate new columns, filter records, summarize groups
and layer charts across the [full local CSV](live-table.md#analyze-a-local-csv).
Use **Join CSV** and **Apply model** to [compare measurements and worksheet predictions](live-table.md#join-csvs-and-evaluate-a-worksheet-model).
On a saved model analysis, use **Fit model** to [estimate parameters and inspect residuals](live-table.md#fit-a-worksheet-model).
Select a mark to inspect its source row or the records in a group.
Choose **Add linked view** to [connect charts and tables](live-table.md#link-charts-and-tables).
In a linked analysis, select a mark or drag a numeric range to filter
the others. Shift-select a mark to inspect it. **Clear** restores all results.
Choose **Bind quantity** to [use the selection in worksheet equations](live-table.md#bind-a-live-worksheet-quantity).
For a running average or a rate of change, [transform a sequence](live-table.md#transform-a-sequence)
in the analysis editor.
**Extract** copies a range and chosen columns into a portable worksheet
table for offline use and investigations.

**Keep the original CSV with your workspace file.** A local table stores
its values in this browser. On another device, use **Refresh** to select the
source again. Refresh also reads changes from an existing link on request.
Undo restores the previous snapshot. Existing extracts retain their values.
See [CSV storage and working ranges](live-table.md#size-and-responsiveness).

To plot an embedded CSV directly, choose **Chart** on the table. Selecting one numeric
column first suggests a histogram. Select two columns for a scatter plot or a
bar chart with category labels. Check the column choices in the preview.
**Line**, **Step** and **Area** follow table order and break at missing pairs.
**Step** holds the previous observation until the next. Bars keep repeated
labels separate. The chart reports skipped records.

Choose **Apply chart** to save the view on that dataset. Use the arrow keys
to move between observations and **Show row** to see the source. On a histogram,
choose **Inspect bin** and step through its records. **Table** and **Back to
chart** switch temporarily. Use **Edit chart** and **Restore table** to remove
the saved view. These actions preserve existing worksheet links. Agents can
inspect the same rows and propose [CSV views](../reference/mcp.md) with
`setCsvView`.

To use **one measurement in the worksheet**, select a numeric cell and choose
**Use as input…**, or drag the cell’s link handle to an equation. In **Worksheet
input**, review the file, row, column, value and units. An exact column name match
suggests a missing input. You can choose another missing name or enter a new name.
The preview shows up to three directly affected equations. **Define quantity** adds
one source-linked input for every unbound use of that name. It preserves the CSV
and other worksheet inputs. Undo removes the definition.

Choose **Vary input** on a source-linked quantity to preview an assumption
on its own, including in Focus. **Cancel** discards the preview. **Accept
value** updates the worksheet assumption and preserves the original CSV cell
and its units. Joint target searches keep source-linked quantities fixed.

For example, with `P = force*speed` and `speed = 3 m/s`, using 24 N as `force`
gives 72 W. Varying `speed` to 4 m/s previews 96 W. A speed column in the CSV
doesn't change the worksheet speed.

For a **separate table and plot**, select column headers and choose **Calculate
rows…**, or switch to **Separate table & plot** in the cell review. Check which
columns and rows to use. **Connect & calculate** evaluates the equation for those
records, leaving worksheet inputs unchanged. Even a one-row result belongs to
the table. To resolve a missing worksheet input, use **Worksheet input** instead.

Measurement unit fields accept supported unit names, products, quotients and numeric
powers, such as `V*A`, `V/A`, `cm^2` and `1/s`. Use `1` for dimensionless data and
keep numeric scale factors in the measurement cells. Scalar references and whole-column
calculations use the same unit conversion. Absolute Celsius uses a standalone `°C` or
`degC`; use `K` for temperature differences. The original cell value and declared unit
remain available in the source trace.

Calculated measurement plots retain global extrema and prioritize failing and selected
records within a 1,000-point display limit. The caption reports the displayed count;
when failures or selections exceed the limit, a notice identifies omitted records.
**Show failing records** opens the filtered results table. A requirement's summary
opens the records outside that specific requirement. **Previous failure** and
**Next failure** cycle through every failure, including records beyond the current
table page. **Show source record** reveals the original CSV row; Alt+Left returns to
the result. Filtering and navigation preserve the calculation and saved source data.

Numeric unit fields accept compound notation such as `2 V*A` and `2 min`. In general
worksheet expressions, group compound unit suffixes explicitly, for example
`power := 2 (V*A)`, so names such as `A` can also remain worksheet variables.
`duration := 2 min` uses minutes, while `min(a, b)` remains the minimum function.

### Use a Python model

If a model already exists as a Python function, put it on the canvas as a block. The code
stays in Python. Give every input a number as its default. Units, ranges and limits are
optional and go in the signature:

```python
"""Heat sink."""

def evaluate(
    load: "A" = 65,
    width: "mm [40, 140]" = 84,      # the range the solver may choose from
) -> {"temperature": "°C <= 95", "gap": "mm >= 10"}:
    ...
    return {"temperature": ..., "gap": ...}
```

Drop the file on the canvas, or choose **Insert → Python model…** and enter the folder that
holds your files. Manifold reads the signature; it does not run the file. To name the folder
when you start the canvas, use `MANIFOLD_MODELS=path/to/folder make canvas`. For operating
corners in the file, add a [declaration](../reference/cli.md#python-models).

This adds an equation for each input, the block, and its
results and limits. An input whose name already exists on the canvas connects to that equation.

- **Nothing runs until you press Run.** The code runs with your permissions and is not
  sandboxed, so read it first. Your approval covers that exact version of the code, until you
  reload the page. If the file or the Python beside it changes, the block asks again.
- **After that, the function is part of the canvas.** Results move while you drag a value.
  Equations, plots, design maps, tolerance studies and the solver all work through it, in every
  operating corner. One Undo reverts an edit and its results.
- **What would change this?** shows how far each input or result can move before a limit fails.
- A result is shown only for the inputs it was computed from. If the function fails or has not
  run, its results are unavailable and its limits do not pass.

#### Chain blocks and pass structured data

Insert several Python blocks on one canvas to wire multi-domain models together (see
[`docs/examples/darpa-pod/`](../examples/darpa-pod/power_budget.py)). Matching scalar input
names connect automatically; inserting a second copy of the same model auto-prefixes its
rows so multiple instances coexist without collisions. Press **Wire** on any block to rebind
scalar inputs or structured data ports to upstream blocks (with unit and cycle checks and
one-step Undo).

To pass time series, ray bundles, tables or arrays directly between Python blocks without
flattening them to scalars, annotate the parameter or return entry as `"data"` (with a
default of `None`, `{}` or `[]`):

```python
def evaluate(duty_profile: "data" = None, r_sink: "K/W" = 0.65) -> {
    "t_peak": "°C <= 85",
    "temp_trace": "data",
}:
    ...
```

Structured payloads pass between Python workers by content handle, so dragging upstream
inputs, running corners, and invoking the solver all stay live through the full chain.

#### Physics validity regimes, provenance and bench CSV verification

Design checks test whether requirements pass; **validity regimes** test whether the physics
model itself still applies. Accept `valid=None` in a Python model and call
`valid(name, ok, detail)` (or return `"_valid": {"laminar": re < 2300}`):

```python
def evaluate(t_optics: "°C" = 40, f_number: "1" = 2.0, valid=None) -> {"spot_rms_um": "um <= 15"}:
    if valid:
        valid("paraxial", f_number >= 1.4, f"f/{f_number:g} violates paraxial blur model")
    ...
```

When a regime is breached, the block shows an **Out of model regime** banner and any
downstream check fails with the exact regime violation instead of reporting a clean pass.
Tag input rows with provenance (`datasheet`, `bench-calibrated`, `first-principles`,
`surrogate`, `estimate`) and an optional `sourceNote` via `setQuantitySpec`. To check a
Python block against measured data, drop a bench CSV onto the canvas and click
**Compare bench CSV** on the block to inspect RMSE, signed bias and worst-row error.

#### Open a Git-native project folder

Keep `manifold.msys`, plain `.py` models, part CSVs, bench CSVs and an optional `answer.json`
in one folder checked into Git (see [`docs/examples/darpa-pod/`](../examples/darpa-pod/manifold.msys)).
Start the canvas on that folder:

```sh
MANIFOLD_PROJECT=docs/examples/darpa-pod make canvas
```

Manifold opens `manifold.msys` automatically, watches it for two-way sync, and discovers the
folder's Python models (or `models/` subfolder) while keeping execution human-approved. In CI
and pull requests, run the exact same folder from the CLI:

```sh
node apps/canvas/tools/manifold.mjs ci-check docs/examples/darpa-pod --allow-execution
node apps/canvas/tools/manifold.mjs diff base-dir candidate-dir --allow-execution
```

`diff` reports per-corner gate margin deltas and flags regressions alongside structural changes.

#### Discrete OTS catalogs with Python models

Import one or more CSV part catalogs (such as [`heatsinks.csv`](../examples/darpa-pod/heatsinks.csv)
and [`housings.csv`](../examples/darpa-pod/housings.csv)) and bind their columns to inputs of
a Python block chain in the BOM Synthesizer or `run_study`. Manifold batches the discrete
combination sweep across all operating corners and rejects any hardware combination that
violates a requirement or breaches a Python block's validity regime (`outOfRegime`).

#### Read and change the code

**Code** shows the function. When the file changes, for example because an agent edited it, the
block shows the changed lines before you run it, dependent worksheet checks stop showing stale
green passes until you press **Run**, and each result then shows its earlier value.
**Edit** changes the file from the canvas. **Save and run** refuses code that does not parse.

#### Show plots, tables and images

Return anything that is not a single number, and the block shows it below the results. Leave
these names out of the return annotation.

| Return | Shown as |
| --- | --- |
| `{"time (s)": [...], "pack": [...], "case": [...]}` or a DataFrame | Lines across the first column, or a table if a column holds text |
| `[...]` or `(x, y)` | A line |
| A 2-D list or array | A map |
| A matplotlib figure | An image |

**Add to canvas** turns columns into ordinary canvas data, which you can plot and compare.

#### Slow models, disk cache and paired fast surrogates

A function that takes more than about 25 ms cannot follow a moving value. It reruns after each
edit, and one that takes more than 5 seconds runs only when you press **Run**. The block shows
the time and a **Stop** button. To show progress, accept `progress=None` and call
`progress(0.4)` in the function.

The local server caches completed runs, structured data artifacts, and fitted approximations
under `.manifold-cache/` (keyed by model code digest and exact inputs, ignored by Git).
Reloading the canvas reuses cached runs and fitted approximations after you press **Run**,
while keeping code execution human-approved.

For multi-fidelity physics (for example, a fast reduced-order surrogate alongside a slower
high-fidelity solver), define `<function>_fast` next to `<function>` in the same `.py` file
(such as `evaluate_fast` beside `evaluate`):

```python
def evaluate(load: "W [10, 100]" = 40) -> {"t_peak": "°C <= 85"}:
    ...  # high-fidelity solver

def evaluate_fast(load: "W [10, 100]" = 40) -> {"t_peak": "°C <= 85"}:
    ...  # fast surrogate for live dragging, maps and solver
```

Manifold pairs `evaluate_fast` automatically, uses it for live dragging and studies (marked
**≈**), confirms the chosen design with `evaluate()`, and displays the signed discrepancy
(**Fast vs. full**) right on the block.

If a slow model does not define a paired fast function, **Explore with an approximation**
runs the model at 24 or more points across the ranges of its inputs and your operating corners,
fits a stand-in, persists it in `.manifold-cache/fits/`, and marks estimates with **≈** until
confirmed by a real run. Changing the code invalidates the cache, and the CLI never uses an
approximation.

## Configure the workspace

**View** in the document header is always available, even when the toolbar is hidden.
### Read, explore or present a worksheet

In **View**, choose **Worksheet** for editing or **Explore** to use the Focus
workspace and try changes before accepting them. **Present** shows the accepted
worksheet in a read-only document, with calculation sections, results, checks,
notes, drawings, response plots and table previews. Finish editing or leave a
trial first. **Show all work** reveals folded steps and formulas temporarily.
Use **Print / PDF** for the browser's print dialog, or Escape to return to the
same canvas. A PDF is a snapshot, not a live workspace. Linked external views
stay on the interactive canvas; check table previews before sharing.

Choose **View → Density** for smaller type and closer rows (**Compact**),
the usual spacing (**Comfortable**), or larger type (**Presentation**). This
is a personal browser preference. It does not overwrite manual placements or
change the worksheet. Adjustable input numbers are tinted; intermediate work
is quieter. Terminal results, group highlights and pinned results stand out.
A check's margin or shortfall uses unrounded values, not the displayed digits.

Use **View → Theme** to switch between **Graphite**, the default with the Aurora
logo, and **Classic**, the purple palette with the original logo. Manifold remembers
the choice across workspaces and updates other open tabs in this browser. If browser
storage is unavailable, the choice applies to the current tab until you reload.
Changing themes leaves the worksheet, its saved plot settings and Undo history intact.

Use **View → Panels** to show or hide Inspector, Relationships, Results, Table and Agent.
Panels share a tab group when docked on the same edge. Drag a panel tab to a labelled
left, right or bottom destination, or use its position selector without dragging.
Arrow Left/Right and Home/End switch focused tabs. Collapse a dock to a narrow strip;
select its tab or Expand to restore it. Closing a panel does not delete engineering work.

Drag the canvas toolbar's grip to any edge, or choose its position (including hidden)
in **View → Toolbars**. Resize panels using their boundary; focused boundaries also
support arrow keys and Home/End. Escape cancels an in-progress resize or drag.
On narrow screens, side panels overlay the canvas instead of squeezing it away.

In **View**, name and save a workspace preset, load it later, or delete it. Saving the
same name replaces that preset (up to 12). **Reset workspace** restores the uncluttered
canvas and top toolbar without deleting presets or changing engineering content.
Chrome preferences save automatically in this browser on this device. They are not part
of a downloaded `.manifold` file, named authored canvas layouts, or document Undo history.
A save failure leaves the live layout unchanged and reports the problem. Invalid stored
preferences remain untouched until an explicit Reset. Docking is in-app only;
separate OS windows and arbitrary editor splits are not included. The Agent panel also supports
an in-app floating presentation; other panels remain docked.

### Compose a live view

Choose **Insert → Live view** to start empty. To start with existing objects,
select worksheet values, notes, plots or datasets together and choose
**Live view** on the selection toolbar. Search for **Create live view**
to run the same command. A new view links
to the sources at their existing positions. You can move it with the left
grip or resize it from the bottom corner. Use **Edit layout** for its title,
size and column count. The panels wrap when the view narrows.

Use **Add panel** to bind a source. Select a panel title to visit the
original. Change the display or its column span with the pencil. The
panel menu duplicates, reorders or removes one panel at a time. Deleting
a panel leaves the original intact. Removing a source requires releasing
its references first. Duplicating a whole view keeps its bindings unless
you duplicate the sources with it.

- Combine a live response, a check, a note and an editable query. Use the
  [live table guide](live-table.md) to join datasets and compare measurements
  with predictions. Select a chart point or table row to highlight the
  contributing records across panels. Shift-click to toggle additional rows.
- Choose **Pin to canvas** in a plot investigation to save it and place
  its map or components on the sheet in one Undo step. Probing inside a
  panel temporarily drives the readouts, plots and predictions in that
  view. The most recently manipulated investigation supplies the preview.
  Other saved studies retain their own probes. **Reset preview** restores
  the worksheet inputs in the view. Use the source investigation to keep a
  new operating point or design.
- Use **Ask agent** for a draft about the view. The
  [agent interface](../reference/mcp.md#compose-and-inspect-live-views)
  can inspect and edit the panels, bindings and saved selection.
  Save the native workspace to keep the editable composition.
- **Share** lists the included definitions and sources. **Download HTML**
  produces a self-contained interactive snapshot of the saved panels,
  including complete referenced CSV tables, even filtered records. A
  design comparison includes all designs. Otherwise the export uses the
  active design. Recipients can explore and reset the snapshot offline.

### Find an input from a desired output

Hover a live worksheet plot and choose the target icon, **Goal seek**.
To keep the control beside other panels, add the plot as a live view
source and choose **Goal seek** under **Display**.

1. Enter the desired primary output in the unit shown or drag the dashed
   target line up or down. Focus the graph and use the arrow keys for small
   changes, Shift with an arrow for larger changes, or Home and End for
   the sampled extremes.
2. Review the required input and affected checks. The white dot shows the
   current design when it lies inside the graph. If multiple inputs match,
   move the pointer toward a branch or choose a solution below the graph.
   Other inputs stay fixed. In a live view, linked readings and model
   predictions follow the preview. **Reset target** discards it.
3. **Apply** writes the chosen input to the active design. This is one
   undoable edit. A target can violate a check. For example, at 8 Ω a
   32 W target requires 16 V and exceeds a 24 W limit. Applying it leaves
   that limit in place. Offline reports allow exploration only.

The solver searches the saved horizontal plot range. Use **Expand plot**
to change it. Numerical sampling can miss narrow features and returns one
representative input for a continuous run of matching samples. A missing
solution means the search found no verified match. For agent inspection
and edits see [Solve for a worksheet input](../reference/mcp.md#solve-for-a-worksheet-input).

### Build a custom visual

Add a CSV panel or duplicate an existing table panel. Set **Display** to
**Custom visual**. Each layer uses columns of the same query, so editing
the model or data updates the whole chart. The editor previews changes
before **Save panel**. Open **Axes and legend** for labels and log scales.
See [Layer measurements and predictions](live-table.md#layer-measurements-and-predictions)
for a worked example.

### Canvas tabs and comparison

Use **+** in the bottom strip to open another view of the same worksheet.
Each tab keeps its model scope, zoom, pan, selection and Back history. To
work inside a model and keep its parent handy, use **Open in new tab** in
the model header. Double-clicking the model body enters it in the current
tab. Changes to an equation or input update every view.

Double-click a tab name or press **F2** to rename it. **Left**, **Right**,
**Home** and **End** switch tabs when the strip has focus. Close a tab
with its **×** or **Delete**. The last tab stays open. Tabs are
remembered within this browser’s workspace storage budget. Tab navigation leaves the file
and Undo history unchanged. Edits made before switching still use Undo.

**Compare tabs** shows the previous tab beside the editing canvas. With
one tab it creates a second view. You can also drag a tab onto the right
side of the canvas to compare it. The panes stack when space is tight.
Pan or zoom the read-only pane independently, or use its arrow keys,
**+**, **−** and **Home** to pan, zoom and fit. Click an object in the
comparison to bring it to the editing side, or choose **Swap panes**.
Specialized tools, datasets and checked calculations have compact
representations there. **Close comparison** keeps both tabs.

**View → Panels → Inspector** follows a single selected input, equation,
check, plot or worksheet model. Use it to follow inputs and consumers,
trace a value, edit its source, inspect checks, pin a result or open a
model in a tab. The available actions depend on the selection.

Click a calculated number to open the same result inspector without
docking a panel. Compare the equation to the line with substituted readings.
Open **Source equation** for the exact worksheet text. The readings are
rounded for display; checks and margins use unrounded quantities. A strict
limit fails at equality, even when its margin is zero. **Checks** includes
downstream checks; **Used by** lists direct consumers and response plots.
Use **Explore** beside a governing input to start a trial, **Trace** to
follow bindings on the worksheet, or **Plot** to graph the response.

Select a worksheet result and choose **Relationship lens** in the Result
inspector, or choose **View → Relationship lens** for a selected row.
Arrows go from a source to its uses. Choose **Upstream** for prerequisites,
**Downstream** for results, checks and plots that depend on this row, or
**Both**. A **Shared** source feeds multiple visible uses and appears only
once. Scroll to follow long chains. Each card names its group, even if
folded. Choose another worksheet card to center its own relationships;
**Back** restores the previous focus and filter. Press **Escape** or close
the lens to return to the original selection, folds, and camera. The lens
does not edit the worksheet. It respects reduced-motion settings.

Choose **X-ray** beside Pan, or hold **F8** for a quick look while
you’re outside an editor. A custom F8 binding takes precedence. Hover
over a plot, model, check or equation to highlight its connections without
changing your selection. The card shows values and checks for the active
worksheet scenario, even when a plot is previewing a different trial.
Choose **Hold X-ray** to keep the card on one object while moving around.
Follow any row to inspect its source, including folded math, and use
**Back in X-ray** to retrace your steps. Choose **Follow pointer** to
resume hovering. Press **Escape** or release a held F8 to leave X-ray.

The experimental tiled editor still opens saved arrangements through the
**Editor arrangement** selector. New installations start with one canvas.

### Live model dashboards

Choose **New dashboard** in the tab strip to work with up to 24 live models.
The dashboard starts with the top-level models. Add a nested model using
**Add model**, or use **Arrange** to move or remove cards. **Connections**
shows the values that one displayed model supplies to another. Select a
model name there to jump to its card.

Adjust a parameter and watch the results and checks update across cards.
Open the model to edit its equations in a worksheet tab. **Undo** and
**Redo** apply to worksheet edits. The card order and membership are personal
to this browser, so removing a card leaves the model and its equations intact.
Use worksheet tabs for side-by-side comparison.

## Ask the canvas assistant (experimental)

The assistant is optional: the canvas works without it. Start Manifold normally with
`make canvas`; no second terminal, separate companion startup or copied connection URL is needed.

1. Select the sparkle on a model card or live response plot to ask about that object.
   This also works on dashboard cards. You can right-click an object and choose **Ask agent**,
   use **Ask agent** on a scalar model or open **Ask assistant** from the document header.
   The panel remembers where you opened it even if you move or collapse it.
2. Type a question or request, such as “Set displacement to 3 mm and explain the effect.”
   **Enter** sends; **Shift+Enter** inserts a newline. The first request connects automatically
   using the detected Pi provider, default model and credentials. Opening the panel alone does
   not send a model request.
3. In the default **Review edits** mode, the canvas highlights affected objects and
   summarizes the proposed changes. You can hide chat and still review the edit on the canvas.
   **Apply edit** accepts the entire batch as one Undo step. **Dismiss** leaves the worksheet
   unchanged.

The panel offers questions specific to the attached object. Choosing one fills an editable
draft. Type `@` at the start of a word or click **@** to find objects by name or type, including
equations inside folded models. Use the arrow keys and **Enter** to attach a match or **Esc**
to return to the draft.

The names above the message show which objects you are asking about. Once you start writing,
selecting another object leaves the draft focused on the original objects. Editing a queued
question restores its attachments. Click a name to remove it or choose **Use selection** to
replace the list. To ask a follow-up, click the object name beside **You** in the current chat.
This restores that question’s focus or adds those objects to a draft you have started.
The assistant can still inspect the worksheet. **What the assistant can access**
explains provider access and approval boundaries.
Multiline drafts grow as needed; conversation and edit reviews scroll independently above the
composer. New responses follow the latest text unless you scroll back; **Latest response** returns
to the bottom. Responses support headings, lists, tables, code, LaTeX mathematics and Mermaid
diagrams, with copy controls for code and the original response. Use `$F = k x$` for inline math,
`$$...$$` for display math, and a fenced `mermaid` block for a diagram. Diagram source remains
available to inspect or copy; incomplete or unsupported diagrams keep their source readable.
Raw HTML, remote images and executable links are
not enabled. Follow source footnotes within the conversation without opening another canvas.
Settings, messages, diagnostics and source diffs use the workspace palette, including its dark theme.

The docked panel has one header. Open **Agent panel options** with the arrow beside **Agent**
(or **Chat** in a shared dock) to move the panel, collapse the dock or close the panel.
You can also drag the title to a dock edge. Shared docks retain their tabs and keyboard navigation.
Hover over the dot beside the title to check connection status. The permission mode stays visible
below the composer.

Use **Float assistant panel** to work beside a canvas object and **Dock assistant panel** to return
to its saved dock side. Drag the floating header to move it or the corner grip to resize it.
Both controls accept arrow keys, with Shift for larger steps. **Escape** cancels a pointer gesture.
Floating geometry is temporary. On small screens the floating panel becomes a bottom sheet.
Panel placement and visibility are personal preferences. Agents can inspect the worksheet
without moving or opening the panel and cannot change its position or your permissions.

Use **Expand chat** for a wider transcript or diff, then **Exit expanded chat** (or **Escape**) to
return without changing where the panel is docked. **Hide chat** (or **Escape** from the normal
chat view) hides the panel without ending the session, stopping requests, or clearing the
conversation, queue, draft or pending proposals. Select the Agent status pill or **Ask assistant**
to resume.
Recent sent messages and answers are restored when you reload the same canvas in the same
browser tab. Restored chat is for reference: the next request starts a new model session and
does not send the earlier transcript. If a request was running, it is marked as interrupted.
Drafts, queued messages, screenshots, canvas action details, pending proposals and permissions
are not restored. The transcript is not included in saved workspace files.
To discard the conversation, open **Assistant settings** and choose **End & clear chat**.
Confirming ends the built-in session, stops any active request, clears the saved transcript and
discards drafts, the queue and unaccepted proposals. Accepted edits remain in the worksheet.
Docking, floating or hiding the panel does not reconnect or send model requests.

Answers can link directly to inspected objects and model inputs, such as **Spring → Displacement**.
Click a reference to bring its exact target into view and briefly highlight it, without opening an
editor, accepting an input draft or changing the worksheet. References use IDs returned by inspection
in that request, not guesses based on names; the panel displays the inspected label. Unknown,
removed or unavailable targets report the limitation instead of navigating elsewhere. These links
are navigation aids, not evidence that a claim or numerical result has been validated.

Choose **Review changes** on the canvas to inspect the same batch as the proposal in
chat. For example, if the assistant proposes changing displacement from 2 mm to 3 mm,
the original input stays at 2 mm until you apply the batch. The preview distinguishes
edits from their calculated effects and flags failing checks. Each visible object gets
an outline. Numbered labels show the current and proposed values where space permits.
A dashed outline indicates a downstream effect. A red outline flags a failing check
or removal. Plots and models can appear as effects even if their definitions stay
the same. Several hidden changes share one label on their folded model or plot.

Select a label to see its details. **Previous change** and **Next change** walk
through the batch, including effects outside the viewport. The locate button
beside a change takes you to its object or folded card. When several proposals
are pending, use the arrows in the header to review each one separately.
If an intervening edit changes the worksheet, **Apply edit** becomes unavailable.
Ask for a refreshed proposal.

Use **Current** to hide the proposal and **Proposed** to show its effects. Existing
worksheet plots draw compatible lines on the same axes with a dashed overlay and a
hollow proposed point. Changing only the swept input can move the point along the same
curve. Model cards show changed outputs next to accepted results. Review shows how
the margin changes for each affected check. These are worksheet projections. The
preview does not run external calculations or replace checked evidence.

For proposals that only update compatible assigned worksheet inputs, **Keep as
alternative** saves the proposed inputs under a name without switching your working
design. Equations and layout remain shared. A proposal that also changes relationships,
model structure, drawings, or other content must be reviewed as one batch.
The workspace storage budgets apply to saved scenarios and their assignments.
Older builds may reject files with more than 16 scenarios.

Open **Compare designs** on the scenario bar and select two designs to compare
changed inputs, results, and check margins side by side. If one of them is the active
design, compatible plots show the other design as a dashed overlay. **Promote to
Original** copies the right-hand design’s inputs into Original after confirmation,
switches to Original, and retains the saved option. One Undo restores the prior design.
Named alternatives travel with the workspace file.

In chat, proposal cards show input changes, changed constraint outcomes and whether a
computation result is current. **Review changes and diagnostics** opens source diffs and
validation findings. **Show on canvas** locates an existing target without applying the edit.
Proposal validation does not run computation or assess physical validity.

Each turn shows its current phase and keeps a collapsible record of its canvas actions, including
failures. **Waiting for model** is the default; **Model is reasoning** appears only if Pi reports that
phase. Reasoning text and raw tool payloads are not shown. Reading earlier messages, selecting text
or opening details pauses scroll-follow. Use **Jump to latest** to resume it.

The composer starts with room for two lines and grows as you type. Press **Enter** to send or
**Shift+Enter** for a new line. While a request runs, press **Enter** or select **Queue follow-up**
to queue up to three messages. They run in order in the same conversation after the current
request finishes. Each uses the selection and settings from when you queued it. Edit or remove
an unsent message from the queue above the composer.

To include a screenshot, paste it into the composer or choose **Attach screenshots**
(the paperclip). Preview or remove attachments before sending. A message can include
up to three PNG, JPEG or WebP files, with or without text. Large images are resized
or compressed for the request. Select a model that accepts images. Drafts and the
queue stay local until sent; sent screenshots go to the selected model provider and
are not saved in the workspace.

**Stop** immediately revokes canvas-tool access, keeps any partial answer, and pauses the queue.
A failed request also pauses it. Choose **Resume queue** when ready. If the workspace or
connection changes, move a message back into the composer and send it explicitly. Failed,
stopped, and disconnected turns stay in the transcript. **Edit and resend** loads the original
prompt into an empty composer without sending or replacing a draft.

Use the model/thinking control beside the composer to search available models and choose a
supported thinking level. Choices apply to the next request; switching models within the current
provider preserves the conversation. Each response identifies its model, thinking level and access
mode. Controls are locked during a request so its settings cannot change underneath it.

Below the composer, choose **Read-only** for inspection, **Review edits** to approve each
batch, or **Edit without review** to apply supported, validated canvas edits immediately.
Each applied batch is one Undo step. Direct edit access requires confirmation, does not apply
old proposals, and is not saved in the workspace. Opening another workspace or ending the
assistant session returns direct access to **Review edits**. Switching to read-only dismisses pending
proposals; switching back does not revive them. No mode grants shell or file access, automatic
computation, or access to actions that the assistant's tools do not support.

Use the **Assistant settings** gear button to configure the built-in assistant, or choose
**Connect an external agent** there to [set up a separate MCP client](agent-tools.md#use-an-installed-agent-from-the-canvas).
Existing Pi
configuration is read from `~/.pi/agent` (or `PI_CODING_AGENT_DIR` set when starting Manifold).
Disconnect before changing providers or supplying a different API key. Use settings to refresh Pi
configuration or disconnect. If setup
is missing or connection fails, submitting opens settings and preserves your text instead of
sending or discarding it. Toggling settings never clears the request draft.

The assistant can use these canvas tools after you submit a request:

- **Inspect canvas:** drawing marks, representation IDs/positions, groups, plot definitions,
  the invocation point in world coordinates, the current viewport and measured object frames.
- **Look at canvas:** a bounded image of the viewport or one visible object. This is offered
  only to models declaring image support. Captures exclude assistant/settings UI and page
  chrome; requested images go to your configured provider. Images are ephemeral, not saved in
  the workspace. A canvas/document or camera change during capture requires a fresh look.
- **Inspect plot:** exact derived worksheet curve points, or retained scalar-analysis/sampling
  outcomes with their actual result status. Worksheet plot inspection lists each output series and
  the range actually sampled, including any automatic expansion. Reading never executes a computation.
- **Propose edits:** create/revise/delete drawings, add drawing labels and connectors attached
  to rectangle/ellipse drawings, move representations, group/ungroup, create or update multi-line
  worksheet plots, remove redundant worksheet plots, change equation result display units, or
  create scalar-model sweep setups, alongside equation/note/model-input edits.

Drawing, plot and layout changes appear in the proposal review and share one atomic Apply/Undo
with any engineering edits. Grouping alone preserves positions; arranging uses explicit world
coordinates. A scalar sweep setup needs an explicit **Compute** after the edits are applied. This remains a
bounded declarative tool set, not arbitrary mouse/keyboard control, shell access or permission
to execute code. It does not yet expose every manual canvas action, renderer resize or view-navigation
operation. Screenshots help interpret layout but are not numerical or checked computation evidence.

For a provider without existing credentials, open **Configure an API key** in settings, enter
it, then connect. A supplied key is held only in this connection's memory; it is never written
to Pi, browser storage or the workspace archive. You must reenter it after disconnecting.
Existing Pi sign-in can be reused without entering a key.

The local canvas server starts and manages its Node companion automatically when the assistant opens,
and shuts it down with the server. Setup, model discovery and Connect make no model inference
request. **Refresh Pi configuration** rereads credentials/models after an external Pi login.
Catalog presence is not a guarantee of account access; use your known working Pi model if a
provider rejects a selection. OAuth-only/cloud providers may still require their normal Pi login
or environment configuration; there is no embedded OAuth login flow yet.

Requests and inspected canvas content are sent to your configured model provider and may
consume its quota or incur charges. This version can inspect the whole bounded worksheet and
scalar models, not just the selected objects. Selection is attached when you send a request.
No shell/file tools or automatic computation are enabled.
Derived values are not current checked computation evidence; compute explicitly through
normal canvas controls when needed. Validation does not certify engineering safety.

You can keep editing while the agent works. Finish or cancel drafts in canvas editors before
sending a request or applying edits, including direct edits. If you change the worksheet,
ask for a fresh proposal based on your latest work. **Stop request** revokes further
tool access for that request and preserves applied changes. **Hide chat** keeps pending
proposals available. Disconnecting discards pending proposals and preserves accepted changes.
Native workspace files do not include chat or proposals.

The managed bridge accepts the local canvas server and Vite origins (`127.0.0.1` or
`localhost`). This is a local HTTP integration, not a hosted/HTTPS assistant or general
multiplayer service. Node.js and the repository's npm dependencies are required; setup errors
leave normal canvas authoring intact.

**Advanced:** a separately started companion is still supported with
`npm run assistant -- --provider PROVIDER --model MODEL`. Optional `--thinking high` and
`--permissions read-only` select supported initial thinking and access. Open **Advanced: connect a separate
companion** to paste its private URL. For that standalone mode, repeated `--origin` flags
replace its default allowed origins and `--port` selects the port; stop it with Ctrl+C.

## Commands and keyboard shortcuts

Select an equation for **Edit**, **Plot** and **Trace**; **More** holds Duplicate and Delete. The toolbar avoids neighboring worksheet objects and docks below the canvas when no free space fits.
Open **Actions** beside Undo/Redo, right-click, or press Shift+F10 for context commands. Editing, exploration, connections and inspection come first. **Plot options…** lists specific inputs and existing plots; **More actions…** holds exports and secondary commands. Number keys run the numbered items; Escape returns from a submenu. Ctrl/Cmd+K searches the full command set.
Click **?** beside the zoom controls in the tools row for searchable **Keyboard shortcuts**
reference, or search **help** / **Keyboard shortcuts** with the default Ctrl/⌘+K. Scope notes
explain where keys apply. Escape closes the reference and restores focus; opening from the
writer preserves its draft and caret.

**Personal keyboard configuration:** choose **Customize** to record a replacement, clear a
canvas binding or reset it. **Edit configuration** provides JSON with **Apply JSON**;
**Import JSON…** validates/applies a whole file, and **Export JSON** saves
`manifold-shortcuts.json`. For example:

```json
{
  "version": 1,
  "bindings": [
    { "action": "help.shortcuts", "context": "canvas", "keys": ["F1"] }
  ]
}
```

The configurable IDs are `search.open`, `canvas.fit`, `canvas.undo`, `canvas.redo` and
`help.shortcuts`. Missing records use defaults; `keys: []` unassigns an action. `Mod` means
⌘ or Ctrl; explicit `Ctrl`/`Meta` are also accepted. Use modified letters/digits, F1/F2/F8/F9,
or the default Shift+1 fit key; protected combinations are rejected with an explanation.
Text editing and gestures stay fixed. Changes are saved locally for this browser profile/site,
not embedded in engineering files or their Undo history. Reload already-open tabs to use
changed preferences; importing does not watch or stay linked to the source file. The **?**
button always remains available if keys are cleared.

## Copying images

Select an equation, note, plot or other canvas object, then right-click → **More actions…** → **Copy as PNG**.
Shift-click multiple objects to copy their arrangement together. The same command is
available in Ctrl/Cmd+K command search. Ordinary text Copy is unchanged.

Choose **White background** for a light page or **Dark background** to match the canvas.
Object text and default plot colors adapt to the chosen background. PNGs are tightly
cropped with a small margin and use 2× resolution independent of canvas zoom. Canvas
grids, selection outlines, menus and manipulation controls are excluded; plot labels,
legends and card backgrounds are retained. **Save as PNG…** downloads a transparent
`manifold-selection.png` using the canvas colors. If image clipboard access is denied
or unavailable, **Copy as PNG** downloads the image with the chosen background.
Copy and download confirmations disappear on their own. If the selection is too
large, select fewer or closer objects and try again.

PNG is a visual snapshot, not an editable or recomputable workspace. Use workspace export
when the recipient needs the engineering document.

## Scientific scalar math

New equations support `sqrt`, `abs`, `sin`, `cos`, `tan`, `exp`, `ln`, `log10`,
`min`, `max`, `atan2`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`,
`floor`, `ceil`, `round`, `cbrt`, and constants `pi` and `e`. For example:

```text
theta := 30 deg
F := 500 N
Fx := F*cos(theta)
Fx >= 400 N
```

The projected force is about 433.013 N. Angles are explicit quantities (`deg` or `rad`);
trigonometric functions also accept dimensionless radians. `atan2(y, x)` accepts
compatible quantities and returns radians. Inverse trig functions require dimensionless
inputs and return radians (`asin`/`acos` require [-1, 1]). Hyperbolic and rounding
functions require dimensionless inputs; `round` ties go away from zero. Floor, ceil
and round retain Math.js's numerical tolerance near integer/half boundaries
(`relTol=1e-12`, `absTol=1e-15`), including in Python sampling.
`cbrt(-8 m^3)` returns -2 m and divides dimension exponents by three. `sqrt(9 m^2)` returns 3 m. Functions reject
incompatible units, non-real/non-finite results and absolute Celsius temperatures.
The unit catalog includes the original engineering units plus `rad`, `deg`, `in`,
`ft`, `lb`, `lbf`, `nmi`, `Hz`, `ms`, `min`, `h`, `g`, `A`, `V`, `ohm`, `mol` and `cd`.
Results, model ports and Vary controls use canonical SI units, including radians.

In v3, enter `payload = 220 lb` for pound mass or `leg = 8 nmi` for nautical
miles. Use `lbf` for force. New worksheet edits store the units as `[lb]` and
`[nmi]` to preserve existing formulas that use those names as variables.
If you already have such a variable, type `220 [lb]` to request the unit.
Use explicit brackets for these units inside compound expressions such as
`2 ([lb]/[nmi])`. In measurement, display and optimization unit fields use
plain `lb` or `nmi`.

One pound is 0.45359237 kg and one nautical mile is 1852 m. A direct
pound literal converts with one rounding step, so `99.7903214 kg` and
`220 lb` compare equal. General computations still use floating point.
Checks compare unrounded values. Hover **Rounds to limit** for both values
and their difference when they would otherwise display identically.
**Equal to limit** explains why equality fails a strict inequality.

Function/constant names are reserved in scientific source. New unit names are recognized
in numeric unit suffixes, so `2 A` means amperes while `A := 2 m^2` and `1/A` can still
use an area variable. Use parentheses for a product in a denominator: `1/(x*y)`.
Calls work through dependency highlighting, requirements, Vary, response plots,
reusable models, model analyses and headless/CLI authoring—not just rendered notation.
Arrays, complex numbers, user functions, solvers and symbolic operations are not supported.

Saved equations retain their original mathematics rules. To opt an existing equation in,
select it and choose **Use scientific math (v3)** in its context/search commands.
For reusable models, use the explicit scientific-math action on the equation row.
Undo restores the old rules; already kept calculations retain their original interpretation.
Automation exposes `mathVersion` in worksheet inspection and an `enableScientificMathV3`
edit operation. The older `enableScientificMath` operation remains a v2 opt-in,
never a downgrade. Ordinary edits preserve the source version. V3 reserves its
expanded function names; explicit upgrades can expose name collisions as diagnostics.
New native files require a V9-capable reader; older files remain readable.

## Selection and overlapping work

Selection stays quiet. Hover or keyboard-focus the selected region and open **Region commands**
for three likely actions and More. Alt-click a mathematical term to select it without opening
its editor; dragging notation selects its source. Use the link handle for connections.
For covered work, open context actions and choose **Select underneath** to cycle, or
**Choose overlapping item…** for a named list. Shift+F10 and the header **Actions** button
provide keyboard/touch access. The chosen item is exposed temporarily so its normal controls
are usable; Escape restores normal paint order. Panning keeps that attention intact. Search offers supported plot inputs, existing response
views and recent commands for the current session, along with engineering objects.

### Trace worksheet values

Click a calculated result and choose **Trace**, or choose **Trace values** from a worksheet region’s commands.
Trace opens on **Symbols** with one direct input selected. Pick another input in the
trace panel or click its symbol without replacing the equation. The wire runs through clear
space to the actual term, approaching from above or below as the notation allows. For
example, a source above a fraction can point down to its numerator. A wire breaks briefly
at a square-root bar instead of painting over it. Repeated terms such as `I × I` share
a trunk where they enter from the same side. If there is no clear approach, the term
stays highlighted without a wire or a duplicate label.

Choose **Values** for the numeric working, **Definition** to follow a calculated input,
or **Show uses** for the places a source feeds directly. Connections stay in the list
when offscreen or when no clear route fits. Unresolved names never get guessed wires.

Drag a literal input in the trace panel or its highlighted value in the equation to vary the
source. Left and right arrows nudge it; Shift makes finer adjustments. On the default
canvas, release to accept once, or press Escape during the gesture to cancel. One Undo
restores the original value. Calculated results and CSV measurements are read-only here.
Closing the trace panel restores ordinary equation editing; tracing creates no links.

### Fit an equation or show only its result

Equations fit their contents up to a default width limit. Select a scalar equation
and drag its right edge to give the result more room or to wrap it below the
formula. Use **Display** to set an exact width, **Reset to auto**, or choose
a representation:

- **Full equation** shows the expression and its result.
- **Formula only** leaves the result off the canvas.
- **Expanded equation** adds a substitution line for resolved inputs. The
  approximation sign marks rounded display values. The result uses the original
  unrounded inputs. Select a substituted value to inspect its source.
- **Name + value** or **Value only** keeps just the readout.

The equation calculates in every mode. Double-click to edit the source;
tracing shows the full formula. Display settings travel with the workspace
and support **Undo**.

**Display → Display unit** changes how a compatible quantity is shown without
changing its value. For example, a length can display in mm rather than m. Dividing
that length by `1 mm` gives a unitless number; to display the length in mm, keep
the length in the formula and set its display unit to `mm`.

### Live values in notes

In a worksheet note, type `@` and a quantity name. Choose **Show value of …** instead of
inserting its name, or press Alt+Enter with the quantity highlighted. To convert an
existing name reference, edit the note, put the caret on the reference and choose
**Show value**; **Show name** reverses it. Search for `@requirement` and choose the
specific inequality to insert its bound and its **met / not met** status.

For example, a Venturi note can read “At **7.5 kPa**, predicted flow is **7.697 L/s**.
Minimum flow: **Q ≥ 6 L/s · met**.” Click a live reading to trace its worksheet source.
During exploration, affected notes show **Preview**; canceling restores the accepted
readings. An invalid source shows **Unavailable**, not its previous value.

The editor shows `{{Q}}` for a value and, for example, `{{?Q_check}}` for a requirement.
The note and its explicit identity links travel with the workspace, not copied numbers.
Typing an unlinked name in braces does not run code or look up an object by name.
Compact units such as kPa and L/s in these summaries do not change the worksheet source.

### Pin a result while working elsewhere

Choose **Pin in Results** from the value trace or the worksheet object’s commands.
In **View → Panels → Results**, **Pin a value or requirement…** can add more. Pins
stay visible as you pan or select another object, follow the active scenario, and
mark previews. Click a reading to trace it or use its **Unpin** button to remove it.
Pins are personal to this document in this browser: they resume on reload but are
not saved into exported workspaces and don’t add document Undo entries.

## Adjust a value or explore alternatives

For a quick edit, drag the **↔** handle beside a literal assigned quantity. The
worksheet previews the change as you drag and saves it when you release. One
**Undo** restores the starting value; **Esc** cancels before release. Every 5 pixels
moves one step, about 1% of the starting value rounded to a `1`, `2`, or `5`
increment in the authored unit. For example, `250 mm` moves in `2 mm` steps.
A starting value of zero steps by `0.01` in its authored unit. **Shift** makes the
step ten times smaller. You can also focus the handle and press the arrow keys,
or click it or press **Enter** to type an exact value.

Dragging the equation text still selects source.

### Pull a result into a trial

Click a calculated worksheet result and choose **Trace**. In **Trace values**, open **Try … by
varying…** and pick the input you want to change. This opens a temporary
response curve, even for a result with no saved plot. You can also start on
a worksheet response plot or the **Plot** view of a Focus trial.

Drag the vertical handle on the right edge of the curve. The handle sets the
requested output. The point on the curve shows the evaluated result. Use
**↑** or **↓** to step, **Shift** for fine control, or **Home** and **End**
for the axis endpoints. **Esc** during a drag restores the previous trial.
On a shared axis the handle controls the primary response. Stacked plots have
one handle per panel. To try another change alongside the first, drag the
handle of another editable worksheet input or pull a second response. The
trial lists each input and lets you remove changes individually.

Manifold varies the horizontal input within its range and holds other trial
inputs fixed. When several values on that axis give the same result, the
solver favors the solution closest to the previous input value. **Closest
sample** means the solver could not reproduce the target. A sampled search
can miss solutions. Check the worksheet requirements even after a match.
For example, pulling an 8 Ω heater to 32 W gives 16 V and exceeds a 24 W limit.

Release to leave the trial open. Press **Hold to compare** with a pointer, or
focus the button and hold **Space** or **Enter**, to see the saved worksheet
and linked live readings. Release to see the trial again. A custom reference
stays in place. Choose **Keep as alternative** to save a separate scenario,
**Accept** to change the current one, or **Cancel** to discard the preview.
One **Undo** reverses an accepted change or a saved alternative.

From a model, plot or assigned input, open **Ask agent** and choose **Explore a range**.
You can also ask “How does power change from 12 to 20 V?” The agent can return a
sampled response with an **Explore** button. Red samples indicate a failed worksheet
check. A gap indicates an undefined response. The samples do not establish what
happens between them.

Click **Explore** to open the existing **Vary** controls with the suggested bounds.
If the current value falls outside the range, the preview starts at the nearer endpoint.
Curves and controls follow the preview, including on folded cards. Accepting a value
preserves the original plot bounds. Cancel to clear the preview. If the worksheet has
changed since the response, ask for an updated range.

Choose **Vary** on an assigned quantity to explore without changing saved values.
Drag the value, use arrow keys, or use the contextual slider and value field. Set
the exploration minimum, maximum and step in the input’s authored units (for example, V or mm); plots use the same units. Shift makes
smaller steps. The range controls exploration, not a physical requirement. Equations,
following response plots and authored requirement margins show the proposed state.
Choose **Accept value**, **Keep as alternative**, or **Cancel**. An alternative keeps
the baseline intact and compares affected response artifacts; one Undo removes it.
Select a plotted operating point and choose **Explore value** to use the same controls.
Choose **Focus** to vary several assigned inputs together. Unaccepted previews
are temporary and are discarded on reload or a scenario/model change. In **Vary**,
the configured step replaces the quick-edit step, and releasing the handle does
not save the change.

### Explore in the Focus workspace

Choose **Focus** in the header or use the **View** menu. Manifold remembers
this layout in your browser. You can switch back to the standard canvas at any
time. Both layouts use the same worksheet and saved designs.

Select a plot, result or folded model, then choose **Explore** to see its
inputs first. You can also start without a selection. Pick a resolved input
or drag a worksheet quantity or response plot handle. In Focus, releasing
that drag leaves a temporary trial open for review. Ordinary equation edits
and model controls keep their usual behavior.

- Choose **Add input** or drag another worksheet quantity to include it in
  the same design. Select any input in the trial to edit it and make it the
  horizontal axis. The other inputs stay at their trial values. Each input
  retains its range and step. Removing one restores its saved value.
- Pick a downstream result and switch between **Plot**, **Table** and **Math**.
  Drag the plot marker, use its arrow keys or choose a table row to try another
  value. Math shows the equations used for that result. Expand the checks to
  see affected values and margins. The trial follows you across canvas tabs.
- To work backward, choose **Target** and drag the horizontal line or type a
  value in the result’s displayed unit. Arrow keys move the line, Shift makes
  finer adjustments and Escape during a drag restores the prior target.
  No saved plot is required.
- In **One at a time**, each option changes one input and holds the others
  at their trial values.
  **Vary** shows another input’s curve. **Compare all** also searches upstream
  inputs outside the trial, which may include assumptions you intend to keep
  fixed. **Range** changes the search bounds for the selected input. A sampled
  search can miss solutions. Try a narrower range around a feature of interest.
- From a trial plot, choose **Add outcome** to open **Together** with
  both goals. A pull carries over the requested value even if the curve
  could only show a nearby sample. The other result starts at its trial
  value. Trial inputs that drive either goal start unlocked.
- Choose **Together** to vary several inputs for one or more outcomes.
  **Add outcome** starts a second equation at its current value. Leave it
  there to hold the result steady, or type a new goal. For example, targeting
  22.5 W and 1.5 A together on a resistive heater gives 15 V and 10 ohm.
  Click **=** to choose **At least** or **At most** for a lower or upper
  bound. Both include the boundary. Only an equality goal uses a tolerance.
  Use **± Tolerance** to set a positive absolute tolerance per equality in
  its displayed unit. The automatic tolerance is one millionth of the larger
  absolute value of the target and current result, or one millionth of a
  display unit when both are zero.
- Drag the ring under a goal to adjust it, or focus the ring and use
  the arrow keys. Hold **Shift** for fine steps or press **Esc** during a
  drag to restore the previous target. The tick marks the trial reading.
  The dot shows the first option’s achieved result, using the limiting
  case for that goal when searching across cases. The solver considers
  all the goals together. The worksheet stays unchanged.
- Trial inputs that drive the outcomes start unlocked. Click a padlock to
  hold an input at its trial value or choose **Unlock** to include another
  worksheet input. Click a range to change its bounds. The search refreshes
  as you edit. Other inputs remain fixed.
- With **Solve for** set to **Worksheet only**, a match meets every goal
  on the worksheet. Expand the worksheet checks to see margins. An active
  candidate shelf study can also test the option after the search.
- To search across conditions, choose a saved Design Space under **Solve for**.
  The search starts with Nominal and all saved cases. Expand the case count
  to select a subset. A match uses one design that meets every goal and every
  study requirement in each selected case. A case's fixed values override
  the common design in that case. Study constants stay locked. Saved variable
  ranges provide editable starting bounds for a continuous search.
- Expand an option’s case count to compare readings, fixed inputs and margins.
  The summary shows the worst case for each goal. If a search falls short,
  open **Inputs behind missed goals and checks** and choose a shortfall.
  **Unlock** lets the solver vary an additional assumption. Check that the
  range is realistic before relying on the result.
- If a search with multiple goals misses, choose **Find compromises**.
  Each suggestion lowers one minimum, raises one maximum or widens one
  equality tolerance. A fresh search verifies the revised goals within
  the same input bounds and enforces saved study checks in every selected
  case. Worksheet-only checks are reported separately. Review the proposed
  inputs and margins. **Try** previews the inputs and **Back to trial**
  returns to the original goals. A smaller change may work. An empty list
  does not prove the goals are incompatible.
- Choose **Compare assumptions** when at least one editable input is still
  locked. The original search is the baseline. Each row shows what changes
  when the solver can adjust one additional input and retune the free ones.
  Expand **Assumptions and ranges** to select inputs and edit their bounds.
  Use **Also try selected inputs together** to see if a combination works
  where individual changes fall short. Study constants stay fixed.
- Each row summarizes the first goal. Expand it to review every goal, the
  proposed input values, and any missed checks. **Change … alone** shows a
  different experiment. It holds the baseline option fixed and moves just
  that input by 5% of its range width in each direction, clipped to bounds.
  The limiting case may change. A flat response can still hide an opportunity
  to improve the design by adjusting other inputs at the same time.
- Matches rank by how far the additional inputs moved relative to their
  ranges. This ranking depends on the bounds you set. It cannot tell you
  which change is cheapest or whether a component is available. **Try**
  previews the full option. **Unlock input** or **Unlock group** adds the
  displayed ranges to the main search so you can refine them.
- Expand **Required** or **Conflicting limits** to see which equations and
  cases constrain the search. These limits apply only to the current inputs,
  ranges, goals and selected cases. Unsupported expressions can leave gaps
  in the analysis. A value within the limits may still fail other checks.
- With two or more free inputs, open **Limits** or choose **Trace** beside a
  derived limit. **Trace limits** on an assumption comparison also unlocks
  those inputs at their comparison ranges. **Vary** fixes one input at each
  sample while the solver retunes the others. **Show** plots an outcome or
  another input so you can inspect what changed to reach a match.
- **Samples** sets the initial grid. The trace also includes trial values,
  search results and refinements near transitions. Shading marks what the
  equations rule out. A cross marks a search miss and a square marks an
  unresolved reading. Neither proves that no solution exists. A match only
  verifies that sample, even when neighboring samples match.
- Expand **Range test** inside **Required** to see where the equations
  contradict the goals when the entire input range on one side of a match
  is tested. This can tighten the initial limit. Any gap left between the
  limit and the closest match remains unresolved.
- Drag on the chart or use the arrow keys to review samples. Home and End
  jump to the extremes. **Try** previews the full assignment. **Back to
  trial** restores the trace. **Ask** includes the selected point and ranges
  so the agent can inspect the same trade-off.
- Study cases are evaluated separately. To test stresses acting at the same
  time, add a case containing all those overrides in the Design Space.
- The search tries several starting points and verifies each option against
  the model. Matches appear in order of fewest failed or unresolved worksheet
  checks, then smallest input movement relative to the ranges. A near miss
  does not prove that a solution is impossible.
- Choose **Try** to preview one option on the canvas. **Back to trial** restores
  the previous inputs, goals, search ranges and case selection. The trial's
  candidate shelf study remains independent of the search selection.
  **Ask** drafts a question about the goals and selected cases. Only
  accepting or keeping a design changes the saved workspace.
- **Set reference** remembers every trial input together. New inputs join
  the reference at their saved values. **Recall design** returns to the whole
  reference. Expand any range that excludes the reference value first.
  **Clear** returns to comparisons against the saved baseline. The reference
  lasts only for this trial. Its marker may sit off the curve because other
  inputs differ. The table shows the exact reference separately.
- Pinned readings and design maps follow the trial. **View probe** means a
  separate local preview is driving that card. Choose **Use map point** to
  bring the probed coordinates into a trial while retaining any other trial
  inputs, or **Reset preview** to discard the local probe. A saved design-space
  search keeps its own sample set.
- **Ask** opens chat with a draft about the trial and reference. Review it
  before sending. An existing draft is preserved. Expand the minimized trial
  to continue. **Accept design** updates the active scenario. **Keep as
  alternative** creates a branch and preserves the baseline. Either action
  takes one Undo. **Cancel** discards all trial inputs. A multi-input trial
  stays visible if you switch back to the standard layout during review.

### Collect and compare candidates

In **Focus**, open **Candidates** beside the canvas tabs. A candidate is a
named worksheet scenario. Existing scenarios are already on the shelf.
They share the worksheet equations, so editing a formula updates the results
for all candidates.

1. During a trial, choose **Save candidate**, enter a unique name and press
   Enter. Manifold saves the inputs and leaves both the working scenario and
   the live trial in place. Keep exploring and save another point. **Undo**
   removes the latest save. Use **Save file** to take candidates with you.
2. Compare the live trial, working design and saved candidates side by side.
   The shelf lists differing inputs and results plus every worksheet check.
   The trial panel counts only checks affected by the inputs being varied.
   Filter by type or search by row name. The **Candidates** menu inside the
   shelf lets you choose which saved columns to show.
3. Choose the bookmark on a saved column to use it as the trial reference.
   Your live input values stay put. **Recall design** moves to the reference.
4. Choose **Explore** on a column to try a variation of that candidate. It
   opens a temporary trial with that design as its reference. **Save candidate**
   captures a new variant. **Back to trial** restores the previous trial,
   including its reference, ranges and view. Trials and their navigation
   history are temporary and disappear on reload.

**Accept design** changes the working scenario shown in the header.
**Keep as alternative** saves a separate scenario and switches to it.
On narrow screens, close the shelf to return to the trial controls.

### Find a trade-off between two goals

Choose **Focus → Candidates → Trade space**. Pick two worksheet inputs or
results, then choose **Min** or **Max** for each. For example, minimize
supply voltage while maximizing power. If a Design Space already defines
two compatible objectives, the chart starts with those goals.

The chart compares the working design, visible candidates and any live
trial. Use **Candidates** to change the comparison. The green Pareto
frontier connects the best trade-offs among designs that pass the checks
in view. By default, every worksheet check counts. No other passing design
shown improves on one goal without giving up ground on the other. Ties
stay on the frontier. The line
doesn't evaluate intermediate designs. Use **Design Space** to sample
ranges or test multiple cases.

- Step along the frontier with the arrows. Select any point to see its
  values and check margins. For a dominated design, follow the named
  alternative to see which design matches or improves both goals.
- Select a failed design to see which checks failed and by how much.
  Use the design dropdown to inspect missing values. A design with an
  unresolved value or check stays off the frontier.
- Hover or select a saved design on a linked response plot or pinned map
  to find it in the chart. Several designs can occupy the same position.
  Click again to cycle through them. Other inputs can differ from the
  ones held fixed in a map or curve, so a marker can sit off the curve.
- **Explore** opens the selected design as a trial. **Reference** compares
  it with the current trial. Selecting a point alone leaves the trial and
  working values unchanged. **Comparison table** hides the linked markers.

The chart settings and selection are local to your session. Agents can
inspect the goals, selection and results using
[candidate inspection](../reference/mcp.md).

### Stress-test a candidate and investigate a check

In **Trade space**, choose **Stress test** or pick a saved Design Space
study under **Test conditions**. From a pinned Design Space in Focus,
choose **Test candidates** to start with that study and its displayed case.
The case counts here cover only the visible designs and trial. The pinned
search still reports its full grid.

- **Nominal** evaluates each design's own inputs against the study's
  selected requirements. A named case replaces only the inputs specified
  by that case. The exact trial can fall between or outside grid samples.
- **All cases** requires every selected check to pass and both chart
  values to resolve across all conditions. Each axis shows its worst value
  for the chosen direction. Those two values can come from different
  cases. The details show the source of each value and limiting margin.
- Switch cases to see which designs qualify. The count on each case is
  for the group. Its dot shows the selected design's result. Linked plot
  and map markers keep their worksheet coordinates and take their status
  from the current test. The comparison table always shows worksheet values.
- Select a check margin to see the inputs that affect either side. Choose
  an input to vary it in a temporary trial. When a case fixes an input,
  varying its baseline leaves the case override in place. **Ask** drafts
  a question about the selected design, case and check for your review.
- Select the trial's case count to inspect a failing check. Its regular
  affected-check list still reports the worksheet calculation. Select a
  check there or in the comparison table to investigate it on the worksheet.

**Try point** on a pinned search starts a trial from the held point's
variable values, even if the point failed. Case overrides stay in the
study. **Back to trial** restores the previous trial when there was one.
Only explicit save or accept actions change the document.

### Find where two designs trade places

In **Focus → Candidates → Trade space**, choose a saved study under
**Test conditions**. With two designs available, **Crossovers** scans
one editable input at a time behind the result and its checks. It uses
the study bounds where available and suggests a local range otherwise.
Open a finding to compare the selected design and a second candidate.
You can change either design, the case, result, direction, target or range.

- Both designs get the same value of the swept input. Case overrides
  still apply. **Worst across cases** uses each design's own worst
  reading for the selected direction and checks all selected requirements.
- Scrub the graph or use the arrow keys. Choose either end of an observed
  interval to inspect the samples on opposite sides. A design can lead
  on the result and still miss the target or fail a check.
- The scan starts with up to nine samples per input. The detailed view
  starts with up to 41. Both refine observed changes within the study
  budget. A narrow reversal between samples can go undetected.
- **Try A** or **Try B** previews the design and shared input on the
  worksheet. The case stays in the study. **Ask** drafts a question about
  the selected sample. **Save investigation** keeps the settings and
  reruns them on the current model when reopened. Save a live trial as a
  candidate first if you want to keep that pair.

### Find decisions that change only when assumptions move together

Choose **Interactions** beside **Crossovers** in Trade space. The scan
looks for changes in which design leads, which passes its checks and
which meets the target. It starts with editable inputs shared by both
designs within the study or suggested ranges. An input overridden in
every selected case cannot contribute to the scan.

Select a finding in **Combined effects**. The outlined cell is the exact
sample. Use the arrow keys or drag to compare nearby cells. For a pair,
compare the reference, each change alone and both together. For **3+
inputs**, the map shows two axes and holds the other changes fixed.
The reference on that map includes the held values. The finding compares
against the original designs and checks every smaller combination at the
reported values. Choose a row under **Undo one change** to see what
happens if just that input returns to its original value.

To explore your own combination, choose two axes, edit the ranges and grid,
then choose **Hold another input** for each additional assumption. Select
a held input in an axis menu to swap it with the plotted variable at the
current cell. **Try A** and **Try B** preview the complete assignment.
**Save investigation** keeps the axes, ranges, resolution and held values
so you can rerun the map on the current worksheet.

The search probes a finite set of directions and scales. Verifying a group
of four changes requires checking 15 smaller combinations, including the
baseline. Larger groups cost more. A scan can miss other interactions
even if it stays within the evaluation budget.

### Compare robustness under input variation

In **Focus → Candidates → Trade space**, choose a saved stress test, then
**Robustness**. Pick a case or all cases. The comparison includes visible
designs and the current trial. It leaves each design fixed and runs in
the background. Choose **Save investigation** to keep the setup. It is
separate from the Design Space's nominal uncertainty sampling.

1. Choose an output and optionally require a minimum or maximum in its
   display unit. **Checks only** uses the saved requirements. Each draw
   must also resolve the output across the selected cases.
2. Add uncertain inputs. Enter deviations around each design in the
   displayed input units. For example, −0.2 and 0.5 V test a 12 V input
   from 11.8 through 12.5 V. If a case sets 10 V, it tests 9.8 through
   10.5 V in that case. Use zero on one side for one-way variation.
   Starting ranges are examples. Replace them with defensible tolerances.
3. **Draws** defaults to the smaller of 128 and the available study budget,
   reserving room for a trial when possible.
   Use the same draw count, input order, ranges and seed to repeat a test.
   Each input uses independent stratified uniform samples. One draw applies
   the same offsets across designs and selected cases. Results depend on
   those assumptions and cannot establish real-world reliability.
4. **Test extremes** separately checks every combination of the low and
   high offsets. Four inputs add 16 combinations per design and case.
   If the comparison exceeds the evaluation budget, select fewer candidates
   or cases, reduce the draw count or turn off the endpoint tests.
   Passing the endpoints alone cannot guarantee the interior.

Select a design to see its baseline, pass counts and 5th, 50th and 95th
percentiles of the worst selected case reading for each complete draw.
The least favorable reading follows the requested threshold direction,
or the study objective when there is no threshold. An output without a
saved objective defaults to maximizing. Expand **Case results** and
**Extremes** to inspect the least favorable output and the offsets used.
A different draw can fail a separate requirement.

**Measurement priority** replays each draw with one offset removed and
counts pass-to-fail and fail-to-pass changes. A large count indicates
sensitivity to that input at the chosen ranges and target. A zero can also
mean another condition already fails. Unresolved pairs stay separate.
Select an input to explore the design in a trial or **Ask** to have the
agent review the same comparison. Saving or accepting remains explicit.

### Optimize a design under variation

In **Robustness**, set up the comparison above and choose **Optimize design**.
Select a visible candidate or the current **Trial** under **Start from**.
Use **Add design input** for each value you can change. Enter nominal bounds
in the displayed worksheet units. Suggested bounds come from the study or
extend 10% on either side of the starting value (one unit for a zero start).
Check them against the design constraints.

Design bounds and deviations answer different questions. For example, you
can choose a nominal supply between 10 and 12 V and still test ±0.5 V around
it. A design at 12 V can see 12.5 V in a test. A saved case override replaces
the nominal input before deviations apply.

**Search designs** keeps each proposed design fixed across the baseline,
the same seeded draws and any enabled extremes for all selected cases.
It favors designs that pass every requirement and optional output threshold,
then improves the least favorable output. If none pass, check the reported
misses before using a proposal. The bounded search can miss improvements.

Compare **Best found** with smaller changes when available. Change is the
straight-line distance from the starting design after dividing each input
change by its search range. It does not estimate cost. Expand **Limiting
deviations** to see the offsets behind the worst reading. Each reversal
restores just one starting value and repeats the tests. These effects can
overlap, and the search budget may leave some reversals untested.

**Try design** previews the proposal alongside the candidates, keeping
the starting design's other assignments. **Save candidate** keeps that
alternative without replacing the working design. **Save investigation**
keeps the search settings. **Ask** lets the agent inspect the same search and explain the
trade-offs without editing the worksheet.

### Find which assumptions affect a design

After setting up **Optimize design**, choose **Explore assumptions**.
You can go straight there or open it after **Search designs**. Enter
**Extra range (%)** and choose **Check assumptions**. The analysis keeps
the original target, requirements, case overrides and sampling settings.

**Design limits.** The reference is the best design found within the
original bounds. If it misses, Manifold tests one design limit at a time
while allowing other design inputs to move within their existing bounds.
An extra 10% on a 6–10 V range allows up to 0.4 V beyond either end.
The search works back toward the original limit after finding a pass.
Compare the full input table and the distance to the target. A result just
over the threshold can have very little margin. A finite search can miss
solutions and cannot establish the smallest possible change.

**What to measure first.** These tests hold the reference design fixed.
Each test scales both ends of one deviation range, narrowing it on a miss
or widening it up to double on a pass. Expand a row to see the tested
offsets and worst reading. A switch at 10% narrower means a ±2 V tolerance
would need to be about ±1.8 V in that test. Verify that assumption with
measurements before changing the model. The smallest observed relative
switch comes first. **No switch** means the tested variations alone did
not reverse the verdict. Several inputs can interact, and an unresolved
reading cannot establish a switch.

**Try alternative** previews the passing proposal with the changed limit's
input selected. **Try within bounds** previews the reference. Neither
action changes saved study bounds or tolerances. Use **Save candidate**
to keep a design. **Ask** lets an agent inspect the same results, replay
the inputs and explain the trade-offs. Return to **Optimize** to revise
the nominal bounds. Changing a test setting clears the diagnosis.

### Save and revisit an engineering question

In **Focus**, open **Candidates → Investigations**. **New** starts a
robustness comparison on a saved Design Space. Choose a plot first if
the worksheet has several. You can also start from a comparison,
optimization or assumption check that you have already run.

1. Once results are ready, choose **Save** in the candidate shelf.
   Name the investigation and optionally record a finding or a question.
   The workspace keeps the selected designs, case scope, output, target,
   sampling settings, deviation ranges and any search bounds. To start a
   saved search from a live trial, save the trial as a candidate and
   select it first. Temporary trial values are excluded.
2. Open **Investigations** on the Focus tab bar to return to the library.
   Select a question to compare its saved designs against the current
   worksheet. Results are recalculated. The saved note is your original
   text and can become outdated. An unavailable study reports the
   dependency to review, such as a missing case or a changed unit.
3. Review the worst output across the baseline, draws and enabled
   extremes. A pass requires every selected check and any target to
   hold throughout the test. The vertical mark shows the target. When
   distant values hide differences, **Near target** zooms the linear
   scale and marks off-scale values with arrows. Toggle to **Full scale**
   to include them. Select a design or its linked mark on a plot to
   inspect its limiting case. Plot positions use worksheet coordinates.
4. **Inspect design** opens the detailed comparison. Use the play button
   on a saved question to rerun its full analysis. Changing the settings
   leaves the saved version intact until you choose **Save → Update
   investigation**. To compare another assumption, give the revision a
   new name and choose **Save as new**. Removing an investigation leaves
   its candidates and worksheet intact. Save, update and removal support
   workspace Undo.

Named investigations travel with the native workspace. Shared plot and
live view reports omit these settings and notes. Agents can
[inspect, rerun and edit investigations](../reference/mcp.md#save-and-rerun-candidate-investigations).

### Display units and read response plots

Select an equation and choose **Display**, or click the result unit.
Choose a compatible unit such as `mm` or enter a compound unit. The live
preview shows the conversion. **Reset unit** restores automatic units.
Display units include engineering prefixes (such as µm, kN and kPa) and
psi. These choices do not introduce new reserved names in equation source.
Hover over the result to inspect its full stored precision in the selected
unit, or in base units when the display unit is automatic.

Under **Number format**, choose **Fixed** for decimal places, or **Significant**,
**Engineering** or **Scientific** for significant digits. The initial worksheet
default is four significant digits. **Apply** saves the change for this equation.
To use the same format across the worksheet, choose **Set as worksheet default**
before **Apply**. This equation now inherits the default. Other equations with
their own overrides keep them. Choose **Worksheet default** to remove an
override or **Reset default** to restore four significant digits across
inheriting equations. These changes affect display only, not the calculation.

Select an equation and choose **Plot response** from its context menu or search,
or **Plot** in its toolbar. When the equation has one eligible input, the live
plot opens immediately. When several inputs are eligible, select the named
response to plot. The curve follows the worksheet definitions and current scenario;
opening or reading it does not run Python.

Each live plot has four tabs in the same frame. **Response** shows the
interactive curve. **Equations** shows its inputs and source equations in
worksheet order, including folded math. **Data** lists the plotted samples
in the axis units. **Checks** shows the current values and status of limits
on the plotted outputs. Use the pencil next to an editable equation or check
to open its original worksheet definition. Finish a preview before editing.

With a plot tab focused, use **Left** and **Right** to switch, or **Home**
and **End** to jump to the first and last views. Switching tabs leaves
worksheet positions, folding and Undo history unchanged. The selected plot
tab is temporary and starts at **Response** when the plot reopens.

Use **Fold math** to work from a live plot. The count includes the resolved
equations behind its lines in this model. Inputs, notes, requirements, errors,
grouped rows, dataset calculations and equations shared with an expanded plot
stay visible. The plot keeps updating as you edit inputs. A single-line plot
shows its current result in the heading. Click that value to trace it back
to its inputs. Multiple lines show values in the legend.

Select the plot and choose **Edit source** to edit its primary equation directly.
Use **Show math** to bring the whole derivation back at its saved positions.
Folding is saved per plot, supports Undo and leaves the calculation unchanged.
New plots start expanded. You can ask the assistant to fold the math when
creating a plot. Removing a plot keeps the worksheet equations.

On a live response plot, **Explore** opens **Vary** for the horizontal input.
While open, dragging the curve previews a value. Review the effects and choose
**Accept value**, **Keep as alternative** or **Cancel**. Outside a preview,
dragging the curve edits the active scenario on release. **Esc** cancels a drag
and **Undo** reverses a committed edit. Plot drags use six significant digits in
the input’s authored units when rounding stays within 0.01 screen pixel. Type
the exact input when precision matters.

Agents can use `inspect_plot` to find the input ID, source, editability and
accepted results. For editable worksheet inputs, review a what-if change using
`prepare_edit` with `updateEquation` in **proposal-only** mode and inspect its
diff before applying. Interactive pointer motion and unaccepted previews are
temporary UI state. The agent can also edit a separate native file candidate to
retain both versions.

Use **Edit lines** to add equations that depend on the same input and
have compatible output units. The lines share one y-axis. Stroke patterns
distinguish the lines without relying on color. The legend, curves, and markers
use the same color for each output. Select a legend entry to
highlight that line without hiding the others or changing the scale. Select it
again to clear the highlight. In **Edit lines → Line colors**, select a color
swatch to override that line’s color, or choose **Reset** to use the palette
again. Select **Apply** to save the change with the plot. Agents can inspect
saved colors with `inspect_plot` and change them with `setPlotLineColor`.

Live plots expand the range and resample when the design point moves outside
it. For retained sampled evidence, choose **Run checked calculation** from the
live plot. This creates a separate checked response for the primary line, leaving
all live lines in place. To specify a sampled range, select the equation, search
for a request such as `Plot P versus F from 5 to 50 N`, and choose **Run checked
calculation**. Undo removes the created plot without changing its sources.

Checked plots keep their original sampled range and expand only the view,
without extrapolating. The checked plot distinguishes retained samples from the
live design point and marks stale samples when they are no longer current. Opening
retained evidence does not itself run Python. When results share the same output
and input, search lists their requested ranges and run numbers. Use **Inspect
Python** to inspect or edit the sampler and **Run Python** to run a draft or
refresh paused evidence.

Hover over a response plot to show the nearest sample’s x and y values on the
axes, in the plot’s units. On a multi-line plot, a guide connects each y value
to its curve at the same x.
Focus **Read points** and use Left or Right to step through samples, or Home and
End to jump to the ends of the sampled range.

### Investigate and share a result

Choose **Investigate** on a live plot or imported CSV. On a plot, look
beside **Expand plot**. Start from the question you want to answer.

- [Follow measurements across views](csv-study.md). Brush a range or choose
  a bin. The selection follows original row numbers across the charts and
  table. If a response uses that dataset as an overlay, select a measured
  point under **Linked responses** to find the original row. Large overlays
  retain a subset of observations. The CSV views use the full table.
- [Design Explorer](design-space.md#design-explorer). Choose **View → Design
  Explorer** to save a named problem from worksheet equations, check the
  current design across cases, search and filter trade-offs. Plots are optional.
- [Explore a design map](surface-study.md). Change two inputs together and
  check the cross sections, failed samples and precise operating point.
- [Build interactive components](instruments.md). Connect input sliders to
  readings, drawings and constraint indicators. The map and components
  follow the same probe. You can use either view on its own.

**Save investigation** stores the views and selection on the source. A
saved selection highlights the original table and matching plot measurements.
For editable inputs, **Keep as design** saves a named alternative in the
same Undo step. Use **Save & ask** and **Explain this selection** to draft
a question with the source attached. Review and send it when ready.

Save a normal Manifold workspace to continue editing on another computer.
**Share → Download HTML** creates a separate offline interactive snapshot
of the current investigation, including preview changes. The file contains
the linked equations, active values, relevant checks, document and scenario
names, and the complete source table for a CSV investigation. Filtering or
selecting rows does not redact them. Review the data before sharing.

The recipient can explore the snapshot in a browser and choose **Reset view**.
Their changes stay in that window. Later worksheet edits require a fresh
export. An exported view carries no chat history or access to the live canvas.

### Compare outputs and measurements in a linked plot

Select a live response plot and choose **Expand plot**. Hide **Settings** for a
larger chart. You can pan, zoom, or choose **Zoom to range** and drag horizontally
across any panel. **Reset** restores the opening horizontal bounds. Use **Cancel**
or Escape to leave the worksheet unchanged. **Apply to plot** saves the preview
as one edit, including the visible horizontal range. Undo restores the prior plot.

- Choose **Line**, **Scatter**, **Area** or **Step** for the response. Each
  output can follow that choice or use its own style. Scatter shows the
  calculated samples. Step holds each sample until the next. Changing styles
  keeps the same equations and measurements.
- Choose **Designs** to compare the outputs at each saved design's own inputs.
  Each quantity has its own scale and zero baseline. **Pass** or **Fail**
  refers to checks on that output. A missing status gives no guarantee. Use
  **Data** on the canvas for the values. Choose a response style to return to
  the sweep with its saved range and measurement columns.
- Select other equations driven by the same input. Use **Shared axis**
  for compatible outputs or **Stacked** for independent vertical scales. Selecting
  a different unit dimension automatically stacks the outputs.
- Enter horizontal limits in the input’s authored unit. For a shared vertical
  axis, clear **Automatic limits** to set bounds in the primary output’s display
  unit. Use **Display units** to preview compatible output units. Applying them
  updates the same worksheet results and converts their manual plot limits.
  Clear a unit field to restore automatic units. Logarithmic axes require positive limits. A log X plot uses 81
  geometrically spaced samples. Nonpositive log values and undefined samples
  leave gaps. Zooming into a region resamples the equations.
- For measured points, import a CSV with units in brackets at the end of each
  header, for example `supply [V],power [W]`. Use `[1]` for dimensionless data.
  In **Measurements**, select the file and check both column mappings. Matching
  dimensions alone cannot tell you which measurement a column represents.
  Observations overlay the primary response. The plot retains up to 512 valid
  pairs, including extrema. It reports invalid or omitted rows. **Data** lists
  the retained measurements with source row numbers separately from predictions.
- Move across a plot or focus **Read points** and use arrow keys to compare all
  panels at one input. A dashed limit and shading indicate sampled worksheet
  check failures. A gap or unshaded interval does not establish a continuous
  guarantee. On the canvas, selecting a position opens a temporary **Vary**
  preview. Folded response models and dashboards show the same saved settings.
- In the expanded plot, choose **Measure**. Use the A and B sliders or select a
  marker and click a curve. The markers snap to calculated samples. Read the
  endpoint values, signed change and average slope for each response. Missing
  endpoints show a dash. Markers are temporary and clear on reconfiguration.
- **Restore automatic plot** previews a return to the original expanding
  range behavior. It clears measurements, logarithmic scales and fixed limits,
  keeping only additional lines compatible with the primary axis. Apply to confirm.

The agent can inspect compatible outputs, columns and sampled values, then
propose the same configuration with [configurePlot](../reference/mcp.md#configure-linked-plots-and-measured-points).
These settings apply to live worksheet plots. Checked calculations and their
retained samples remain separate.

### Experimental marking menu

An optional experimental marking menu opens with Shift+Space. Its four equation
directions are Edit, Explore (plot), Connect and Inspect (trace). The directions stay
fixed across object types; Explore varies an assigned quantity. Hold the shortcut,
flick and release Space; the menu appears after 180 ms if you need guidance. Tap the
shortcut to show it immediately, then click or use arrow keys and Enter. Escape
cancels. Other objects offer their own primary actions. Secondary commands remain
in the contextual list and search. Text editors retain Shift+Space typing and native
context menus; Space-drag still pans. The marking menu can also be found in search.

## Navigate and arrange work

Over the canvas, a notched mouse wheel zooms around the pointer. Two-finger trackpad
scrolling pans, and pinch zooms, without changing a setting. Browsers don't always
identify wheel input reliably; Ctrl/Cmd+scroll always zooms, and Shift+scroll pans
sideways. Tables and editors still scroll normally.
**+** and **−** zoom around the center of the viewport
by 5% of the current scale at the default speed. Choose **View → Zoom speed**
for **Fine** (2.5% per step), **Standard** (5%), or **Fast** (10%). This also
adjusts wheel zoom sensitivity, but touchscreen pinch still follows your
fingers directly. The setting stays in this browser, not in the workspace.
Agents can inspect the current camera and zoom speed through `inspect_canvas`; input
preferences remain user-controlled. Middle-drag or Space-drag also pans;
open the **Zoom** menu (the current percentage) for **100%**, **Fit selection**,
or **Fit all**. **Fit selection** is also in the selection commands and in
**Ctrl/Cmd+K** search when there is a selection. It frames the selected visible
objects without changing the worksheet or Undo history. Double middle-click and
**Shift+1** still fit all the work; **Ctrl/Cmd+0** resets to 100%.
Agents can use `look_at_canvas` with a visible object ID to examine that object
without changing the user's camera.
Drag blank space or Shift-click to select several objects. Movement and arrangement
preserve mathematical meaning. Guides use nearby work; hold Alt to bypass alignment and
docking. Passing over another object does not replace it or immediately rearrange it.
Hold near its edge until **Release to place beside / stack below** appears; labelled outlines
show the complete proposed arrangement. Releasing during **Hold to…** remains free placement.
A group header moves the group; an individual grip previews leaving it and closing its gap.
Escape restores the starting layout and one Undo reverses the accepted drop. Keyboard/context
menu grouping remains available without a hover gesture.
Enter finds room for the next line without moving explicitly placed work.

### Organize workspace

Open **View → Organize workspace** or search for it with **Ctrl/Cmd+K**.
Switch between **Current** and **Proposed** to compare layouts. Open
**Review moves** for the individual positions, including folded equations.
Choose **Apply layout** to accept the moves together. **Cancel** or **Esc**
leaves the layout alone. One **Undo** restores the previous positions.

With enough room, the layout puts inputs on the left, plots and worksheet
models in the middle, and results and checks on the right. It combines columns
or stacks them to fit narrower views. Notes and intermediate calculations go
below. Folded equations stay folded, with space below the visible work for
**Show math**. Open a worksheet model to organize just its contents.

Drag an object into place to keep it there on future passes. The preview
marks fixed objects with dashed outlines. Groups, drawings, data sources,
checked calculations and explicit positions from older files also stay put.
Use **Organize** on a selection to reposition those objects explicitly.
Organizing never rewrites equations or changes their evaluation order.

Agents can preview the same layout with `inspect_canvas` and apply it using
[`organizeWorkspace`](../reference/mcp.md). The planner estimates the sizes of
new objects until the canvas can measure them.

### Create a model from a plot

Right-click a live worksheet plot and choose **Create model from plot**.
You can also select the plot and choose **Create model** or search for the
command. The preview shows the response, current values and checks. Open
the equation count to see the calculations that will move inside.

Name the model and choose which quantities to expose. The horizontal input,
plotted outputs and values needed by other objects stay linked. Shared
sources stay in their original locations. **More outputs** lets you expose
an intermediate result. Choose **Create model** to replace the plot and its
private calculations with one folded card. **Undo** restores the previous
worksheet layout in one step.

The plotted equations and plot must be in the same model scope and the
response must resolve. A visual group that crosses this boundary can keep
an input outside. If the group contains the plot or a plotted result,
ungroup it before creating the model. For a manually chosen boundary,
use **Fold model** on a selection.

### Tune a model

On a response or parameter card, drag a slider or use the arrow keys.
Hold **Shift** for finer steps. **Home** and **End** move to the ends of
the range. By default the chart and checks preview the change, releasing
commits one edit, and **Esc** cancels a drag. The plot input uses the
horizontal axis range. Other adjustable inputs use the worksheet's **Vary**
range around the accepted value. These ranges are controls for exploration.
The model's checks tell you whether a requirement is satisfied.

Choose **Open plot** to work with the full chart or **Calculations** on a folded
worksheet card to edit the original math. If you previously used **Fold math**,
the main equation is revealed temporarily. Choose **Show math** on the plot
to display the rest. Returning to the parent keeps the model folded.

The live assistant can preview a plot boundary with `inspect_canvas`, propose
`createModelFromPlot` and inspect `modelControls`. See the
[MCP guide](../reference/mcp.md) for the request formats.

### Fold a worksheet model

Shift-click the inputs, calculations and checks you want to keep together.
Choose **Fold model** in the selection toolbar or search for **Fold into model**.
Name the model and review its inputs and outputs. Manifold suggests final
calculated results and keeps any ports needed by outside work. A selected
visual group must stay together. Choose **Create model** to replace the
selection on the parent canvas with a live summary. Undo restores the original
selection's objects in place.

The default folded model shows up to two inputs, the main result and the status of its
checks. Drag an adjustable value or use the left and right arrow keys to see the
result change. Click a value to trace it or a failed or unresolved check to open
its source. Choose **Enter model** to edit the original worksheet, then use
the back arrow to return. The model stays folded while you work inside it.

Use **Fold** or **Expand** on an existing model to switch between the summary
and its usual exterior. Zooming leaves the saved fold in place. **Edit ports**
changes which quantities are exposed. **More → Make model** also offers
**Start folded**. Each nested model has its own setting. Worksheet symbols
remain globally unique. Independent scalar instances use separate controls.

### Choose what a model shows

Open **Model options** and choose a **Model exterior**. Keep the default
interface, put adjustable parameters first, summarize several results, or
show a diagram of input and output dependencies. For an equation, a live
response plot or a selected artifact, choose the source to preview. Set
**Main result** and **Lead input** to bring the most useful quantities to
the front. These choices are saved with the worksheet. Folding keeps a
compact version of your chosen exterior.

Hover over worksheet math to preview its dependencies. The outline marks the
current row. A bar on the left marks upstream definitions; a bar on the right
marks downstream equations and checks. Select a row to keep the chain visible
after moving away. To dim unrelated rows and keep the chain in view while
moving the pointer, select the equation and click **View → Reveal**. The
button changes to **Dependencies**. At overview zoom, the chain expands
while other equations keep their summaries. These cues follow worksheet
bindings, not drawing connectors or other equations that share an input.

With automatic detail, zoom below 65% to see each expanded model's name,
main result and check status. Solved named equations with default sizing
and display show their name and value. Select one for its expression.
Response plots show the current result and reveal controls on hover or
keyboard focus. From 65% through 120%, models show their chosen exterior.
Above 120%, expanded models also preview calculations. A manual detail
choice takes priority over zoom. A saved fold stays folded at every scale.

The live assistant can inspect these boundaries with `inspect_canvas` and use
`createWorksheetModel`, `setWorksheetModelAppearance` or
`setWorksheetModelFolded` with the original IDs.
See [the MCP guide](../reference/mcp.md) for agent payloads.

## Save, open and share

The top bar keeps **File**, **View** and the editable document name together.
The dot beside the name shows browser save status. Hover over it for details.
When alternatives exist, switch scenarios next to the title. The adjacent
icons open **Compare designs** and toggle **Overlay original**.

The center tools cover Undo, Redo, **Actions**, **Insert**, selection and
drawing. Open **Shapes** for shape variants or **More drawing tools** for
highlighter, eraser and lasso. **Drawing style** sets the style of future
drawings. Selecting a drawing reveals its editing actions. Use Tab to move
through controls and Escape to dismiss a menu without losing the selection.

The right side has navigation, Focus, search, the file save or download
icon and **Ask**. Hover over an icon for its name. Narrow windows move the
tools below the title. You can still move the toolbar to another edge or
hide it from **View**.

Accepted work and navigation state save in this browser on this device.
**File → New document** creates an independent URL. Keep that URL to reopen it.
The document name is authored metadata and travels inside `.manifold` files. Opening
an older unnamed file uses its filename without the extension. An embedded name takes
precedence over the transport filename. Enter or blur keeps a rename; Escape cancels it;
Undo/Redo restores accepted renames. Legacy browser-only names migrate into the document.
Each file contains one worksheet. Canvas tabs are personal views of that worksheet.

- **Save file…** in the header (Ctrl/Cmd+S) lets you choose a folder and filename for a
  portable `.manifold` copy in browsers that support the save picker. Once you choose a
  destination, Manifold finishes pending edits and writes the workspace there. Cancelling
  the picker does not start a download. Later edits still autosave only in the browser.
- Search for **Download workspace copy** to use your browser's download behavior instead.
  If your browser doesn't support the save picker, the header shows **Download** and
  Ctrl/Cmd+S follows your browser's download settings, including whether to ask where to save.
- **File → Export JSON Canvas map…** downloads a [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/)
  `.canvas` file for sharing in apps such as Obsidian. It shows the accepted, top-level worksheet
  text as positioned cards. It shows the source text without applying scenario overrides or
  resolving links and embeds. Card sizes and positions are approximate.
  The map omits model interiors, source-backed regions, plots, drawings, groups, dependency arrows
  and computation results. Finish or cancel any pending edit first. This is not a backup:
  Manifold does not open `.canvas` files. Keep the `.manifold` file to continue work.
- **File → Open file…** (Ctrl/Cmd+O), or dropping a `.manifold`/legacy JSON file,
  validates the file and loads it under a fresh canvas URL after preserving current work.
  Cancelling the picker or choosing an invalid file leaves current work intact.
- In browsers that grant file access, opening a `.manifold` file this way follows that same
  file on disk. Look for **Linked file** under **File**. Canvas edits do not write to that
  file. While the tab is visible, validated
  updates to the same document appear within a few seconds, without reopening the canvas.
  If asked, choose **Resume file updates** in the notice or under **File** to restore read access. Legacy JSON
  and opens without a file handle are one-time imports.
- A refresh waits for active edits or calculations to finish. If you changed the canvas locally,
  Manifold keeps your work, even after it autosaves, and alerts you to the disk update. Open
  the file separately to see that version. Invalid files or files containing a different
  document don't replace the canvas. A refresh starts no jobs and resets session Undo/Redo.
- The command palette also offers **Save workspace file** (searchable as “export”) and
  **Open workspace**. **Saved in this browser** means browser storage, not a file backup or
  cloud sync. **File** reports when this tab's canvas has changed since its last file copy.

Opening loaded Python never executes it; verified saved results can display, and
changed/unchecked results need **Run Python**. Session Undo, recent calculation history and temporary previews do not travel; explicitly kept
calculations preserve their original mathematics and source records. The active camera and
tool attention remain personal; the document name is portable. Authored groups, tool arrangements and named layouts travel
with the workspace, as described under [portable arrangements](#portable-arrangements).

Local save failures show **Browser save needs attention** and **Retry local save**. Saves detect conflicting
changes from other tabs rather than silently overwriting them. If local saving is unavailable,
**Save file…** or **Download** preserves current work before **New canvas** or **Open workspace**.
Any later edits or computation results require another file save before leaving. The previous browser copy stays
intact. **Review workspace cleanup**
reviews unused history and obsolete saved data separately; it preserves current work,
alternatives, retained Undo and results for restorable artifacts.

**Calculation history** separates temporary Recent states (128 entries / 8 MiB of accounted
data) from explicitly Kept calculations. Keep/Remove use normal Undo, sources remain
inspectable, and Kept data travels in native files. Opening or importing a workspace never
starts computation. Current native captures use V9; older V1–V8 files are supported at import.

## Drawing and diagrams

Use the drawing toolbar below the header to sketch beside calculations. **Pen** and
**More drawing tools → Highlighter** accept mouse or pen input; Pen retains stylus
pressure where supported. Open **Shapes** for Line, Curve, Spline, Arrow, Rectangle, Ellipse and Visual
connector. **Diagram label** creates a drawing label, not an equation or worksheet note. Shift snaps line angles or constrains shapes to squares/circles. Drag a
**Visual connector** between rectangles/ellipses: it stays attached as they move or
resize, without creating a computational relationship.

With **Pen**, draw a rough line, circle or approximately axis-aligned rectangle, then
keep the pointer down and hold still for about **650 ms**. A confident fit becomes a
clean preview. Lift to accept it, or move more than three screen pixels to return to
freehand; another hold can preview again. Short/ambiguous strokes and Highlighter stay
unchanged. Escape, window blur or lost pointer capture cancel the whole gesture.
Changing zoom clears the fitted preview without accepting it.

For the non-dwell alternative, select one pen stroke and activate **Regularize** in
the drawing toolbar using a click or keyboard focus plus Enter/Space. An uncertain fit
leaves the stroke untouched. This is local geometry fitting, not AI or mechanical-symbol
interpretation; it creates no dimensions, constraints or computational dependencies.

**Select / Edit** is the default pointer for both worksheet authoring and drawing
selection; there is no separate Write mode. Click a drawing to select it, Shift-click
for multiple, or use **Lasso drawings**, then drag to move, drag the corner handle to
resize, or use Duplicate/Delete. One click on blank canvas clears object selection and
places the writer there; it does not require a second click. Typing or Enter on an
unselected, focused canvas also starts a worksheet region. Shift-click adds worksheet objects and drawings to the same
selection; blank-space box selection can include both. Drag a selected object or the
selection's move handle to move them together. Mathematical text/control gestures are
reserved for their editing and inspection actions; use the move handle there.
Double-click a label to edit it without switching to label creation; Enter
accepts, Shift+Enter adds a line, and Escape cancels.

To lay out a calculation, Shift-click two or more inputs, equations or checks
in one worksheet scope. Choose **Arrange calculation** in the selection menu
or command search. Unlike **Group**, this aligns the selected rows in a stack
with sources above their dependents. The order uses the active scenario and
includes dependencies through unselected rows without moving those rows.
Changing an equation does not reorder the group. Drag the group grip to move
the stack together. Use **Ungroup** to keep the layout but release its members,
or **Undo** immediately after arranging to restore the previous positions and grouping.

While editing a row in an arranged calculation, press **Enter** to continue
directly below it in the same section. Type another equation and press
**Enter** to continue or **Esc** to finish. An empty writer adds no row.
**Undo** removes the new equation and its group membership together.

**Tab** and **Shift+Tab** select the next and previous numeric literals in
visible equations, wrapping within the calculation. Type to replace the
selection. Moving to another equation saves the current edit. When suggestions
are open, **Tab** accepts the highlighted suggestion first.

The stack starts with sections for the inputs, calculations and checks present.
Choose **Sections** in the group header to give the calculation a title, rename
sections, or add descriptions such as “Applied force” beside the equations.
**Add section** starts a section at that row; **Merge up** removes a section
boundary without removing rows. **Apply** saves the changes together. The
stack aligns assignment signs, simple input magnitudes, and result values and
units on full equations with automatic widths. Long expressions, explicit
widths and expanded views can take extra space.

Click a section heading to hide or reveal its rows. For example, collapse
**Geometry** while keeping the stress calculation visible. Its area still
updates when you change the dimensions. Following a pinned result temporarily
reveals its folded section. **Return to canvas** restores the saved fold state.
In **Sections**, star the inputs and results you want to see when the
calculation is collapsed. Without stars in a category, the summary shows
up to three inputs or up to three final results. Use the group chevron to
collapse the calculation. The values and pass/fail counts for all checks
update with the worksheet, including rows in folded sections. Choose
**Show work** to return to the calculation without losing section folds.
Section names, descriptions, stars and fold states are saved in
the workspace; they do not modify equation source or dependencies.

In **Calculation setup**, choose **Add narrative** and select the row to
write below. Add an explanation, assumption, conclusion or citation.
**Insert value** puts a numbered marker at the cursor and previews the
current quantity. The value follows its equation through renames and
recalculations. Use **Link source** to reference a worksheet note, table,
plot or drawing. Select the link on the canvas to visit the original.
Deleting a linked object removes the link but keeps your prose. A missing
quantity is shown as a dash. Folding a row hides its narrative too.

Agents can propose `arrangeCalculation` with `members` (2–128 distinct region
IDs or creation aliases). Use ungrouped rows or exactly one complete group.
Inspect `inspect_canvas.scene.groups` for the group ID, ordered members and
automatic stack layout. Use `setCalculationGroup` with the group ID, optional
`name`, and complete `calculation` (ordered sections with `collapsed` flags
and `descriptions` keyed by row ID). Preserve section IDs when renaming or
folding. Saved member positions are in `objects[].at`; the
canvas adjusts vertical spacing for measured equation heights. To move the
stack, apply the same offset to all member positions with `placeObjects`.
To detach them, use `ungroupObjects` with the group ID.

The selection toolbar offers **Delete** and **Group** for multiple objects.
With worksheet objects selected, **Fold model** is beside them and **Duplicate**
is under **More**, alongside **Organize**, **Connect** and **Make model**.
Selections containing drawings keep **Duplicate** in the toolbar. Mixed worksheet-region
and drawing duplication uses fresh identities and unique symbol names; internal
bindings follow the copied definitions. **Delete** or **Backspace** removes selected
worksheet regions, drawings and live response plots in one Undo step. Deleting a
plot alone keeps its equations. Deletion refuses to break dependencies outside the
selection. If deletion is blocked, the warning lists the referencing objects
and the selected sources they use. **Show** locates a reference on the canvas;
**Add to selection** includes a supported object without deleting it yet.
Computed views and other representations retain their own actions. Text fields
keep normal editing keys. Agents use `inspect_canvas` with `deletionIds` to
check these references and `deleteObjects` to apply the same deletion rules.

Drawings use one Tab stop rather than one per mark. Alt+Arrow browses the collection;
Home/End focuses its first/last drawing. Enter/Space selects. Arrow keys move selected
objects by 5 units, or 20 with Shift. Escape cancels the current action or clears selection;
from a drawing tool it returns to **Select / Edit**. Escape first dismisses an open
picker or cancels an active gesture without discarding the selection beneath it.
The eraser removes whole marks. **Pan** finishes valid editor drafts and suspends
authoring: drawing tools are not highlighted, and typing/Delete/arrows do not alter
objects. Escape leaves Pan and restores the previous tool; choosing an authoring tool
also exits Pan. Finger-drag pans and two fingers pinch-zoom; Space-drag and middle-drag
also pan.

**Shapes → Curve** creates a quadratic Bézier: click the start, control point, then
end. **Shapes → Spline** creates a smooth curve through clicked knots (2–128);
press **Enter** or double-click the final knot to finish. Both show live previews.
**Backspace** removes the last placed point; **Escape** discards unfinished work.
Choose **Select / Edit** with one curve or spline selected to drag its point handles.
Focus a handle and use arrow keys to move it by 5 units, or Shift+Arrow for 20.
Curves and splines support moving, resizing, duplication, erasing and Undo/Redo;
they are visual drawings, not computed plots or dimensional CAD constraints.

Ordinary drawing gestures save on release as one Undo step. Curves and splines save
only when finished, as one Undo step; each subsequent point edit is another step. A held regularization saves
the original ink first, then replaces it through a second normal history operation:
**Undo restores the exact ink/pressure; another Undo removes the stroke**. Redo restores
the fitted shape. If replacement cannot be accepted, the original ink remains. Selecting
and regularizing existing ink is one ordinary edit. Nothing is saved by the hold preview.
Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. New edits clear Redo. Drawings and attachments travel
in workspace files and local recovery; session Undo/Redo does not. The current bounds
are 2,000 marks, 8,192 points per stroke and 4,096 characters per label, subject to the
shared workspace capacity. The eraser checks
continuous paths between pointer samples, including the release position, so fast
sweeps do not skip whole marks between events.

## Scaled drawings

Choose **Shapes → Scaled drawing area** (or **Scaled drawings → Draw new area**), then
drag a boundary. Open **Scaled drawings** to name the area and set its display unit,
physical scale, grid spacing and dimension visibility. Each area is independent: a
building in feet can coexist with a component in millimetres. Existing drawings remain
unscaled until explicitly assigned or calibrated; equations and worksheet notes are not
rescaled.

The display-unit field suggests metric and imperial units, including nm, um, mm, cm, m,
km, in, ft, yd and mi. Other length-unit names supported by the unit engine, such as
`inch`, may be typed. Mass, angle and other non-length units are rejected. Length fields
accept explicit units and fractions, for example `120 mm`, `6 ft` and `1/2 in`.

- **Display unit** converts measurements without resizing geometry or changing calibration.
- **100 canvas units represent** defines physical scale. Changing it deliberately
  recalibrates all drawings in that area; zoom only changes the view.
- **Grid spacing** defines physical increments. Shape endpoints and pointer moves snap
  when enabled. Minor grid lines thin out at distant zoom levels; the snap increment
  does not change. Freehand ink remains freehand; Shift angle constraints take precedence.
- **Create exact geometry** creates a line with a length/angle or a rectangle with a
  width/height. Select a line or rectangle to **Apply dimensions** instead. Angles are
  counterclockwise degrees. Drafting dimensions use extension lines, arrowheads and
  readable measurements. Width appears below shapes, height to the right, and length
  parallel to a line. Short spans use outside arrows and labels. Nonzero line angles
  appear only on selected lines. These are measurements and explicit edits, not
  persistent CAD constraints.
- To calibrate an existing sketch, select exactly one nonzero reference line, optionally
  with other unscaled drawings, enter its **Known line length**, and choose **Calibrate
  selected drawings**. A new area uses the entered length unit. Existing-area calibration
  affects all its members but leaves their geometry and camera unchanged. Calibration
  and membership assignment are one Undo step.

Dimensions appear on selected shapes by default. **Show all dimensions** is an explicit
per-area option, applied with **Apply area properties**; **Show dimensions** is the master
visibility toggle. Drag a dimension line toward/away from its shape, or drag its label
along the line. These gestures only change annotation placement, never geometry or the
measured value. Manually placed dimensions stay visible when deselected and remain
attached as the shape moves or changes size. Placement survives unit conversion,
Download/Open and local recovery. A release accepts one Undo step; Escape, pointer
cancellation or window blur discards the preview without clearing the shape selection.

Dimension handles support Tab focus and arrow-key placement (Shift moves farther).
**Home** resets that dimension; **Escape** returns focus to the shape. **Scaled drawings →
Reset dimension placement** resets all placed dimensions on the selected drawings,
restoring automatic placement and removing their persistent visibility. Reset and
placement edits support Undo/Redo.

New drawings started inside an area inherit its scale. **Assign selected drawings**
explicitly adds unscaled drawings to the chosen area. Drawings already using another
area cannot be silently reassigned. Moving or duplicating an area carries its drawings;
copies retain independent area references. Delete an area's drawings first, or select
its area and all members together: deleting just the area is refused rather than losing
physical interpretation. Area properties, dimensions and calibration survive local
recovery and native-file Download/Open. Up to 32 areas share the existing 2,000-mark
limit. Unscaled records retain the original `canvas-drawing@1` contract; areas and
unit-bearing drawings use `canvas-drawing@2`. Curves and splines use
`canvas-drawing@3`, including when assigned to a scaled area. Calibration explicitly upgrades selected
revisions, and Undo restores their original version and meaning. This is not a CAD
solver or a fixed-scale printing/export feature.

## Independent model instances

Search commands for **Insert spring model** or **Insert force scale model**. Each card is an
independent instance of a pinned shared definition. Edit a value, Preview, Compute model or Keep
a comparison through the card; Undo first reverts an active preview. Connect an exposed
input to a reviewed public model port or an exact CSV observation (data row/column/declared unit).
Connections do not establish physical equivalence or validity. Existing visual groups remain unchanged.

Model-containing files use application V9, carrying scalar and sampler evidence/resources through the same core receipts;
local Save and recovery use the same capture. Open validates before adoption and starts no jobs.
V1–V7 remain readable at import. Unfinished numeric drafts participate in
file-transition finishing and guards; submitted previews stay transient.

## Capacity and saved-work rescue

The application admits at most 256 worksheet regions and 64 model views, including kept
comparisons. Retained document/evidence/resources are limited to 64 MiB conservative weight
and 4,096 receipts. Local recovery is bounded to 64 MiB physical bytes; native V9 transport
permits 128 MiB, with admission checked before Open. These are rejection limits, not heap,
latency or engineering-validity promises.

If validated old saved work exceeds policy, **Save recovered file** can recover a verified
copy without adopting, acknowledging or overwriting its head. A backup is eligible only when
no newer primary is authoritative; corrupt data is preserved and refused.

## Portable arrangements

Groups, world-anchored tools, closed/pinned representations and named model/camera viewpoints
are authored document content. They participate in Undo, local save and native export.
Named layouts pin exact component revisions so a closed tool remains restorable after cleanup.
Active camera, selection, focus and navigation remain personal attention.

Tool move/resize previews locally and accepts one edit on completion; Escape, blur or
cancellation publishes nothing. Python drafts require explicit Run or discard; file
transitions do not execute them.

## Author reusable models

Use **Create reusable model** in command search. Supported equations from the selected worksheet
regions, or the current worksheet when nothing is selected, seed an editable source proposal.
You can also start from blank. Add named equality equations, expose literal assignments as inputs,
and choose outputs. Publish creates one versioned definition and its first independent instance.
The original worksheet remains editable. Unfinished equations stay in the editor until fixed or cancelled.

Model cards expose declared scalar outputs and canonical units, explicit computation and independent
inputs. **Duplicate instance** shares the pinned definition. **Edit model definition** publishes a new
revision; existing instances remain pinned. **Review definition update** shows revision/interface
changes; Accept updates one instance and its output request with one Undo. Incompatible bound inputs
need explicit reset review. Kept comparisons retain their old source and definitions.

The bounded subset supports 32 equations, inputs and outputs; arithmetic uses the worksheet unit
rules with canonical SI units. Absolute Celsius, cycles, requirements and ambient worksheet bindings
are excluded. CSV/public-port connections remain explicit reviewed instance bindings. Source editing
must be published or cancelled before file transitions. Native files preserve source, graph, instances
and checked results; Open starts no jobs. See [ADR 0035](../design/decisions/0035-authorable-scalar-models-and-general-outputs.md)
for the design rationale.

## Use reusable models together in Design Explorer

Choose **Use in worksheet** on a model card. Pick a prefix such as `front`
and review the proposed output names. Bind each input to a compatible
worksheet quantity or computed result, or keep its current value. For example,
link the displacement of a spring to `stroke = 4 mm`. A stiffness of 10 N/mm
produces `front_F = 40 N`. Link that output to another component or use it
in a check such as `front_F <= 50 N`.

**Place component** adds folded models for the selected instance and any
connected producers you kept. A shared producer appears once within that
placement. One Undo removes the entire placement. A CSV observation starts as
an editable value. For a live worksheet data source, choose its resolved
worksheet quantity instead.

The new models belong to the worksheet. Their links follow worksheet edits.
Open a component to inspect or edit the equations. Later edits to the original
model card or its library definition leave these copies unchanged. To try a
second version alongside the first, place it with another prefix.

A new plot spanning components appears in their nearest shared worksheet.
A plot contained within one component stays with its equations.

Open **Design Explorer**. The menus group quantities by model and list
internal calculations under **Inside**. Choose an editable upstream input
as a variable and a downstream output as an objective. For example, vary
motor current and battery capacity together, maximize flow, minimize mass
and check runtime across pressure cases. Saving a candidate keeps the
chosen inputs in a scenario, with the same connected equations.

## Compare architectures

Open a saved problem in **Design Explorer** and choose **Compare architectures**.
Use worksheet models with exposed inputs and outputs. You can place another
reusable component first or use a named worksheet quantity as a source.

1. Choose a **Component swap** or a port and its new source. A route replaces
   the port equation in the proposed scenario. Downstream equations and plots
   still read the same port. Review every suggested route, including which
   inputs feed the replacement. Matching dimensions alone cannot establish
   that a quantity has the intended physical meaning.
2. Choose **Compare designs**. Check which inputs stopped influencing the
   objectives and requirements. The top table compares worksheet values and
   shows the limiting case for each goal. A saved alternative includes its
   own assumptions. Use a new proposal to isolate a change in connections.
3. In **Grid changes**, select a cell or a legend item to see the same design
   in both systems. Arrow keys move one sample at a time. Use the sliders for
   additional variables. Inspect **Operating cases** for changes to the actual
   margins. **Use worksheet values** returns to the baseline comparison.
4. Name the proposal and choose **Save and activate**. Switch back to Original
   with the scenario selector. Keeping a design from the new scenario retains
   its connections. Promotion to Original only handles input changes.

The comparison uses the saved study and its operating cases. Goal filters and
uncertainty sampling are separate. Run the saved study under each scenario for
those checks. When the grid exceeds the evaluation budget you can still compare
worksheet values. The equations behind both designs remain shared and editable.

## Trace a system from its equations

Open a saved problem in **Design Explorer** and choose **System graph**.
If the worksheet already has models, choose **Worksheet**. Otherwise the
worksheet view opens directly. It follows the equations in the active scenario
from the saved goals and requirements. You can leave the canvas layout intact.

1. Choose a result, check or intermediate calculation in the top menu.
   Select an input to trace it upstream or follow **Used by** downstream.
   The back arrow retraces your path. **Drives** lists the goals and checks
   that depend on the selected row, even through other equations.
2. Expand **Branches** to see calculations grouped by their output and
   the inputs shared with other branches. **Drivers** lists the upstream
   inputs and how many results each feeds. A widely used input may have
   little numerical effect. Test a change before treating it as important.
3. Select an editable driver, enter a value in the displayed unit and choose
   **Preview**. The map shows changes to nominal readings. The right side
   compares worst scores across operating cases. You can explore beyond a
   study variable's saved range. Review any range warnings before relying
   on the result. Saved constants and data readings stay fixed.
4. Expand an operating case to inspect each goal and requirement margin.
   A fixed case input takes precedence over the preview for that case.
   For an expression such as `reserve = min(massPct,min(energyPct,powerPct))`,
   each case identifies which term sets the minimum and shows when it changes.
   Ties include every controlling term. The same applies to named maxima.
5. Choose **Reset preview** or close the graph to discard the trial. To keep
   a change, edit its source in the worksheet and rerun the study.

Previews test one driver at a time against the current worksheet and saved
operating cases. They exclude random variation, stress sampling and score
filters. A passing case satisfies the worksheet checks and can still miss
a design target. The inferred branches describe mathematical dependencies.
Use **Models** to define physical interfaces and component rules.

## Find combinations of input changes

In **Design Explorer**, select a saved problem, then choose **System graph →
Find combinations**. This works on a worksheet with or without models.
Start from the scenario whose current values you want to keep where possible.

1. Select the variables that may change together. Deselect an input to hold
   its current value. Inputs outside their saved range must be allowed to move.
   The search includes active component variables and respects system rules.
2. Choose a sample budget. Enable **Include saved deviations** to test the
   saved stress plan. Choose **Search combinations**. A match must pass every
   check and every saved goal limit in all operating cases. A goal without a
   limit is reported for comparison. Set a limit if it must reach a threshold.
3. Review the current design's issues. If it already meets the targets, the
   search stops. Otherwise, review one example per set of changed inputs.
   Fewer changes come first. Ties favor less total movement, measured by
   dividing each change by its variable's range and adding those fractions.
   One span means a change equal to the full width of a range. This measure
   does not estimate engineering effort or cost.
4. Expand a reset to see what fails when one input returns to its original
   value with all other changes held fixed. A reset outside the saved range
   is blocked by the range itself. An untested reset means the budget ran
   out before the search checked it. Open operating cases for check margins.
5. Choose **Save and activate** to recheck all exact inputs and save a new
   scenario in one undoable edit. The original design and problem are preserved.

The budget covers new designs, including reset tests. The current design is
evaluated separately. A miss describes the tested sample. It cannot prove
that the problem is infeasible. Review the closest sample, unlock another
variable or adjust the budget. Use **Find improvements** to investigate
changes to the ranges or tolerances themselves.

## Explore a design while the canvas stays open

Select an equation or input and choose **Live design**. The same action is in the right-click menu, on response plots and on worksheet model cards. A draft follows the selected equation upstream to its editable inputs. Starting on an input picks a downstream result when available. A model uses its exposed outputs. A plot with a saved design study reuses that definition.

Review the suggested objective, direction and **Input ranges** before searching. A new draft starts with maximization and holds every adjustable value where it is, clamped to the displayed ranges. The default range extends half the distance from the displayed zero on each side, or one displayed unit on each side at zero. Existing plot ranges take precedence. Uncheck a driver to keep its worksheet value even during **Solve all**. Inferred studies start with common conversion factors and gravity fixed by name when possible. You can include them again. Changing the variable list clears the pin.

Drag a held worksheet number or its response curve to move the trial. Escape cancels a drag. Closing the panel discards the draft. **Save study** keeps the ranges, objectives, fixed inputs, checks and limits. **Keep design** followed by **Save both** also saves a passing point as a scenario. One Undo removes both.

Zoom out for compact results and check status. Zoom in and hover or select an equation to see its direct input values, or an input to see the results it drives. These readings appear where the row has spare room. Agents can read the same direct links with `inspect_canvas` and `xray: {id}`.

For an existing problem, open **Live design** in the canvas tab bar, the View menu or **Design Explorer**. Select the study and objective, then edit its limit in the displayed score units. Drag the sampled range slider to see which existing samples still meet the limit without waiting for a new search. For a target objective the limit is the maximum absolute error. Other goals retain their limits. The scan checks every named case and the nominal case. **Stress on** includes the study's saved deviations, draws and optional corners. Grid uncertainty settings are separate.

- **Held** inputs stay where you place them. Drag the map, use arrow keys, enter a value or move a slider. Hold Shift for smaller keyboard steps or to bypass snapping. Change X and Y to look along different dimensions. **Zoom in** narrows the sampled area around the cursor.
- Switch an input to **Auto** to let the solver adjust it within its saved bounds at every point. With one held input you get a response curve. **Solve all** releases all design variables. **Hold all** freezes the result. When a search is slow, the cursor is evaluated separately from the surrounding samples.
- Green dots mark tested matches. Shading describes samples, with no guarantee between them. **Lock nearest match** loads the closest passing sample in the visible axes scaled to the current view, including any adjusted inputs. **Refine point** spends a larger budget at the cursor. A bounded search can miss feasible designs.
- **Pin design** keeps an exact reference for comparison under the same cases and stress settings. **Restore** locks the pinned inputs. **Load inputs** copies only the study variables from a scenario. Other assumptions continue to come from the active worksheet.
- Trial labels and supported plot overlays compare the nominal candidate with the worksheet. The pane shows worst scores. **Try on canvas** sends the nominal inputs to the existing editable trial. **Keep design** rechecks requirements and saves the exact inputs in a new scenario, leaving the original active. A design can pass all requirements while missing a goal preference. Use Undo to remove the scenario.

The tab remembers working controls for each saved study and branch, including unsaved changes to limits, while session storage is available. Closing the tab can discard these local changes. Use Branch or Update to save them with the worksheet. After a worksheet edit reload the study before keeping a candidate. Agents can [inspect and reproduce live design trials](../reference/mcp.md#live-design-trials).

### Search directly on the canvas

Select a worksheet equation, input or plot and choose **Plot search**. Manifold traces the editable inputs and places a live plot on the worksheet. For a study already open in **Live design**, choose **Place on canvas** to carry over the current limits, axes, zoom, pin, Auto inputs and branch reference. The plot can move and resize like any other live view.

- Drag the probe, click a sample or use the arrow keys. Shift makes the steps finer and bypasses snapping. Escape cancels a drag. The axis labels show current values. Choose another held input from either label to change the slice.
- Choose a score and type a limit or drag the goal slider. Green samples meet the checks and limits for that search. The shaded cells summarize individual samples. A boundary between them is approximate. Auto can spend more trials on the probe than on a field sample, so inspect the point before drawing a conclusion.
- Click the score, a limiting case, a bound or **Drivers**. Adjust a value or switch it between held and Auto. For ranges and case overrides, use **Assumptions** to create a separate study. A variable held by every case can be released with **Vary … instead**.
- **Pin** marks the solved position. A suggested improvement or nearby failure moves the probe to the tested inputs and holds them. **Reset search** returns to the saved state. Probing, setting limits and pinning stay local to the open plot until saved.
- **Save** binds this plot to a snapshot. **Branch** puts an independent study beside it using the current trial as the reference. Reference rings show sampled matches under the original assumptions where ranges overlap. Expand **Reference** to inspect the differences. Each save or branch is one Undo. None of these actions writes the trial values into worksheet equations.

Use the plot’s **Ask agent** action to include the working search in context. Agents inspect the saved panel with `inspect_canvas` and `liveView: {id, panel}`, replay its request with `designExplorer`, and use `saveDiscovery` with `createLiveView` or `setLiveView` for durable changes. An independent branch adds `saveEngineeringProblem` and the source request in `view.parent`. Share the native workspace for these plots. Standalone HTML reports omit the problem definitions required to solve them.

### Follow a value through the canvas

Hover over a worksheet row, model, plot or live view to highlight its sources
and the objects that use it. Select to keep the highlights when you move back
to the paper. Live views with a shared source are marked. Check highlights
reflect the saved worksheet. These relationships describe connections.
They do not measure the size of an effect.

Hover, focus or select a card to reveal its tools. Select a live view by its
title. Double-click the title to edit the layout, or double-click the header
of a response plot to change plot settings. Press Enter on a focused
worksheet model to open its contents.

### Seek a constraint margin or objective

Select a worksheet check and choose **Seek margin**, or select a study
objective and choose **Seek score**. If several plots use the same metric,
choose one by name. On the plot itself, click the sample count to open
**Goals and checks** and choose a metric.

Drag the slider through sampled points in order of score or worst check
margin. The plot skips unresolved samples for that metric. The selected
point changes only the displayed axes. Auto inputs solve again at the
probe budget, so the resulting value can differ from the sample.
**Set limit** uses the probe score as a draft limit. Escape closes these
controls. **Save** or **Branch** keeps the trial. Check formulas stay intact.

### Compare a point across the canvas

Select a search title, Shift-click the other search titles and choose
**Compare probes**. This starts **Link canvas** from the first selection and
frames the chosen plots together. Every compatible search can follow it.
This shortcut works with one search panel per card.

Ask the agent to branch a saved search to test different assumptions.
In **Proposed** review you can probe the alternative beside its source.
**Current** hides the preview. **Apply edit** accepts the exact proposed
point, excluding any temporary probe moves. One Undo removes the branch.

Choose **Link canvas** on a search plot and move its round cursor. Compatible plots show a square at the same coordinates. The readout by the square is the receiving plot's score at the linked point. Its round cursor and main score stay where you left them. **Use point** moves the receiving cursor to the shared coordinates. **Save** keeps that trial.

- Matching uses the same one or two worksheet input IDs, in either axis order. A plot with a smaller range reports an out-of-range point. It never silently clamps the comparison.
- Each plot retains its other held values and re-solves its Auto inputs under its own cases and limits. The designs can differ. Δ is the receiving score minus the source score for the same objective, direction and target.
- The worksheet shows nominal trial values and changed checks beside the saved math. A plot's score can reflect a worse case or stress test. Drag a held input on the worksheet to adjust the linked plot. Escape during the drag cancels that gesture. Click a trial value to return to the plot.
- Select **Linked**, click the × beside a trial value or press Escape on the plot to unlink. The link is temporary and ends when the worksheet changes. Worksheet equations stay unchanged.

An agent can read `attention.liveDesign.linked` and replay the axes on a saved plot through [linked coordinates in MCP](../reference/mcp.md). For an unsaved receiving trial, replay its working request with the shared input values.

### Branch from a live search

Choose **Branch** to save your current request, map axes, zoom, pin, Auto
inputs, limits and pause state in one Undo step. A draft becomes a study.
In an existing study a branch adds a discovery with a source reference.
Switch branches with the selector. **Source** returns to the source study
or branch. Choose the pencil to rename a branch and **Update** to commit
the current settings. The Discovery notebook also provides explicit Rerun,
replacement and removal. Rerun starts from the saved settings and calculates
fresh results. It replaces local adjustments.

In a saved study, **Assumptions** shows the search ranges, upstream drivers
and named cases. The hint above the map flags inputs at a bound and overrides
on the worst case for the current goal. These are leads for investigation,
not proof that changing a bound improves the result.

- Change an override across cases or edit a single case. Rename cases when
  their labels include the old values. Use **Create branch** for a separate
  study that keeps the source checks and deviation plan.
- To vary a case input directly, select **Vary … instead**. Review the
  proposed range. This removes that input's overrides and grid uncertainty
  from the new study. Cases with no remaining overrides disappear. The
  original study is unchanged. The new variable starts held at the worksheet
  value. Switch it to Auto to let the solver vary it.
- Release a drag beyond the two-dimensional map to review a wider range.
  If the drag is still inside the full study range, it fits the view first.
  No study is created until you choose **Create branch**.

Expand **Reference** to inspect what changed. Its score uses the request
saved at the fork, recalculated on today's worksheet. **Trial in reference**
uses the new held inputs and solves Auto inputs again under the source cases,
stress and limits. Rings locate passing reference samples within the shared
map bounds. The two maps can use different sample grids. An incompatible
point or changed fixed input produces an explanation instead of a substituted
value. A changed worksheet or source may make a branch stale.

Use the level selector to move between **Design**, **System**, **Mission**
and **Compare**. System traces worksheet calculations, groups and upstream
drivers in saved studies. Select a driver to put it on the map or open its
assumptions. For worksheet models, **Compare architectures** opens the
connection search. Mission shows the trial's goals, cases and checks.
Compare runs the related saved branches in parallel, including a replay in
each compatible source. Open a branch to continue its local trial. Changing
a test condition can improve the score without improving the design.

**Ask agent to explore branches** opens a draft question about the current
trial. Review and send it to request alternatives. Review proposed edits
before applying them. See [agent branch operations](../reference/mcp.md#saved-discoveries).

### Discover improvements and test assumptions

**Discovery** starts after the live controls settle. Moving a control cancels
the old scan. Use the pause button to stop and resume background work.

- **Improvements** shows tested alternatives, including simultaneous changes.
  The scan may suggest moving held variables within their ranges. Inputs fixed
  in the study stay fixed. Inspect all goal scores and missed limits before
  choosing a point. Some improvements still miss the target.
- **What to verify** starts from a matching point. It ranks the closest observed
  misses by the fraction of each input's range that changed. Expand a row to
  compare a tested match with a miss while holding other inputs constant.
  When budget permits, Auto inputs also get a chance to recover the design.
  The ranking depends on the chosen ranges and does not measure probability.
- Hover or focus a finding to preview its coordinates on the worksheet and map.
  The diamond shows the two plotted coordinates. Other inputs may also differ.
  **Explore point** holds the exact values, brings the changed inputs onto the
  map and pins the prior point if there was no pin. **Restore pin** returns to it.
  **Search evidence** reports coverage, cases and sampling settings. A bounded
  scan can miss an improvement or failure between samples.

For a draft with a goal shared by a saved study, check the comparison above
the map. **Explore study** carries the same point into the saved test. If
bounds or fixed inputs conflict, **Start from worksheet** opens the saved
study at its own seed instead. Always check the objective direction and cases.

In a saved study, **Other inputs** lists upstream assumptions outside the
search. Review the proposed bounds, select several together and choose
**Branch and search**. The new study and saved discovery preserve the original
cases and deviation plan. Include realistic deviations for new variables
before relying on the results. With worksheet models, **Architectures**
opens the saved study's connection search from the active worksheet. Review
the proposed routes and run the search to compare alternative systems.

The bookmark button opens the **Discovery notebook**. Save a named search,
update it from the current controls or remove it. Rerunning recalculates
the evidence. Changed assumptions or scenarios trigger a warning. Restore
missing inputs or incompatible units before replay. Saving a draft as a
study and discovery takes one Undo. Agents can
[inspect and replay discovery](../reference/mcp.md#discover-improvements-and-risks).

## Test an input outside the current search

In **Design Explorer**, run **Adaptive search** or **Robust search** on a study with a goal limit. Choose **Find improvements → Other inputs**. Manifold tries one additional upstream input at a time and adjusts the original variables with it. Constants, case overrides and grid uncertainty axes stay out of the list. Robust search reuses the same cases, deviations and draws.

Open **Input ranges** to select inputs and replace the suggested ±10% ranges with bounds supported by your data. Each range must include the current value. **Best score** favors the largest minimum normalized margin to the limits. **Closest match** shows the smallest tested change to that input meeting all checks and limits. Other variables may have moved. **Reset** restores just the added input at the best design to show how much it contributed.

Use **Try input** to search a temporary copy, or **Save copy & design** to keep the exact candidate and its expanded study. Repeat on the expanded study to explore another input together with the first. A bounded scan can miss combinations. Check that the proposed settings can coexist, and add deviations for newly adjustable inputs before relying on the result.

## Define the system graph

In **Design Explorer**, open a saved problem with worksheet models and choose
**System graph**. Select a model to inspect the connections between its
worksheet rows and other models. Solid links follow worksheet calculations.
Dashed links show the relationships you declare for this problem.

For a pump study, you might define these rules.

1. Select the variable pump and add **Requires** with the drive controller.
   The controller must contribute to an objective or requirement when the
   variable pump is used. Placing its card on the worksheet is insufficient.
   Use **Excludes** for components that cannot operate together.
2. Select the original pump and choose **Allow replacement** for each valid
   alternative. Once you list replacements, only those models can supply
   substitute outputs for this model. The rule is directional.
3. Give the motor's electrical output and battery's load input the same port
   type, such as `Electrical power`. Give the shaft output and pump input a
   different type, such as `Shaft power`. Both signals use watts. The type
   labels distinguish their meanings. Two labeled ports must match exactly
   on a direct connection. Leave a type blank for ordinary dimension checks.
4. Choose **Optimize when active** on an adjustable input and set its range
   in the displayed units. For example, a low-flow pump can have its own
   efficiency-peak setting. Architecture search varies it only when that
   model and input contribute to the study.
5. Choose **Save system**. The rules belong to the saved problem. They
   apply when testing routes, searching and saving designs. A conflict in
   an existing scenario remains visible so you can repair the design.
   **Clear all** and **Save system** remove the rules. Undo restores them.

A requirement for another component establishes its participation. Use the
worksheet's equations and checks to specify the actual interface, performance
and operating limits. Current worksheet scores can still be inspected when
the graph reports a conflict. Standard parameter studies vary their existing
axes. Use architecture search for the additional component-specific ranges.

## Generate systems

Suppose a pump upgrade needs a controller and the battery must supply both
the controller and a line loss. Place those components on the worksheet.
Leave the new inputs at representative values so their equations resolve.
In the saved problem, label the ports by signal and record that the upgrade
requires the controller. For example, classify the motor output and controller
input as electrical power, the controller output and line input as controlled
load, and the line output and battery input as electrical power.

1. Start from the original scenario. In **Design Explorer** choose
   **Search architectures → Generate systems**.
2. Select the battery load input. For a connected input, the generator keeps
   its upstream signal and looks for intermediate components. For a literal
   input, it looks for compatible sources. With several inputs selected,
   proposals can address one or more. Choose **Required components** to insist
   that specific models contribute to a goal or requirement.
3. Choose **Build proposals**. Review each path, any accompanying substitutions
   and the exact connections. A motor → controller → line → battery path can
   now appear even when none of the new components were wired in advance.
   Other inputs retain their worksheet settings unless a proposal changes them.
4. Select the systems worth testing. **Optimize selected** evaluates the active
   system and each selected design independently. Review the combined Pareto
   frontier and **Save and activate** a result to keep its wiring and inputs
   in one undoable scenario.

Connected inputs and inputs with explicit types start selected. Select
unlabeled literals deliberately. Matching type labels are required by default
when any eligible input has a type. Turning this off allows missing labels
while still enforcing units and rejecting conflicting types. Review the
physical meaning of every connection, especially unlabeled ones.

Generation steps count partial paths and proposed systems. Increase this
budget if exploration stopped early. The adaptive sample budget separately
controls how thoroughly each system is tuned. The generator uses placed
worksheet models and follows their existing equations. It cannot discover a
component absent from the worksheet or establish physical validity.

## Search across architectures

Open a saved problem with worksheet models in **Design Explorer** and choose
**Search architectures**. Start from the scenario whose assumptions you want
to use throughout the search.

1. Review the proposed changes. Manifold looks for model substitutions on
   paths to objectives and requirements, spare components already fed by the
   same signal, and connections saved in other scenarios. It uses the current
   assumptions even when borrowing connections from another scenario.
2. Select the changes that make physical sense. Each group of connections is
   tried together. For example, if a pump requires its controller, include the
   combined group and deselect the individual changes. You can define a group
   manually from compatible ports. Matching units alone cannot verify a design.
3. Set the number of architectures to try and the adaptive sample budget per
   architecture. The active system counts as the first attempt. Individual
   changes come before combinations. Increase the attempt count if more
   combinations remain. Enable saved deviations for a common stress test.
4. Run the search. Each system gets its own adaptive search over the saved
   bounds. Manifold then tries promising inputs on the other systems with the same
   variable set. Systems with different variables still compete on all
   objectives. Their coordinates cannot be replayed one for one.
   These extra checks count toward the totals shown in the results.
5. Select a point on the combined Pareto frontier. A point survives if no
   eligible sample is at least as good on every objective and strictly better
   on one. This includes objectives beyond the two displayed axes. Review
   its connections, exact inputs, limiting cases and requirement margins.
   Select a system in the list to see its best eligible primary score or
   why it contributed no candidates.
6. Choose **Save and activate** to recheck a design and keep its connections
   and inputs together as one undoable scenario. Return to Original to try
   another search from the same starting point.

The results describe sampled designs within the selected alternatives,
bounds and cases. Passing designs satisfy the requirements. Eligible designs
also meet the saved score limits. Compare shortlisted designs under additional
cases or tighter bounds before drawing engineering conclusions.

## Optimize a reusable model

Choose **Optimize model** on a self-contained authored-model instance. Explicitly upgrade its
arithmetic/function equations to scientific math v3 first; legacy v1/v2 semantics are not changed.
Choose **Reach a target value**, **Make an output smaller**, or **Make an output larger**,
then the output (and target), one public input to change, and its permitted closed range.
The input's current effective value appears beside setup. Suggested bounds are not safe engineering
bounds: edit or explicitly review them before saving. All other effective inputs stay fixed;
additional constraints and multiple variables are not supported.

Bounds, target and the numerical tolerances under **Advanced** accept quantity literals such as
`10 mm` or `5 cm`. Bare numbers use the selected display unit. References, functions and arbitrary
expressions are refused by the worksheet's literal-only grammar. Each field shows the value and
admitted model unit that will be used; incompatible dimensions and invalid ranges are identified
inline. Changing a compatible display unit preserves the physical settings; original checked receipts
are not rewritten. Display choices travel in new version-2 settings; version-1 requests and receipts
remain readable. Older readers must refuse required unknown version-2 settings, not reinterpret them.
Input tolerance controls numerical search termination; target error tolerance is numerical, **not
engineering acceptance or physical-validity proof**. Work limits are fixed at 500 evaluations,
200 iterations and 5 seconds, not configurable controls.

**Create optimization** only authors settings. Expand **Settings and actions** to Run or edit.
**Run optimization** explicitly reviews the optional
[SciPy runtime](../development/README.md#optional-numerical-runtime), freezes its identity in the
request, and computes a fixed captured model and all other effective inputs/observations. Open,
reload and rendering never probe the runtime or launch work. Missing/incompatible runtimes leave
the card editable with copyable optional setup guidance; no installation or alternate solver occurs.
Busy workers are an explicit refusal. **Cancel optimization** cancels through the shared scheduler
and explicitly signals the owned numerical worker.

The result leads with current-at-Run and proposed input values, resulting output and target error.
A best candidate at a selected limit is identified, without automatic range expansion.
Numerical work, tolerances, source revisions, program digest and runtime identity remain inspectable
in disclosures. Min/max is a bounded **local search, not a global-optimum proof**.
Target solving requires opposite endpoint residual signs or a satisfactory endpoint; a no-bracket
result does not establish that no solution exists. **Check endpoint outputs** explicitly evaluates
both selected limits using the same captured scalar model. Discontinuous sign changes that fail the
actual residual tolerance are not successes. Domain/work-limit failures may retain an **unconfirmed**
candidate, never an applicable success. Domain failure messages do not invent a failed expression
when the runtime has not identified one. No continuity/domain or physical-validity proof is provided.

**Apply change** is a separate undoable edit after independent captured scalar evaluation.
The adjacent note gives the exact literal replacement and warns if it disconnects a source.
It requires the same current baseline receipt and exact reviewed work, no preview and finished valid
edit buffers. The confirmation offers **Undo this change**, restoring the exact former literal or
connection through ordinary history, in one authored step. Later authored work, preview or a changed
document disables that local shortcut and directs you to global Undo; it never undoes unrelated work.
The result remains inspectable as evidence from before the change. After reload, noncurrent evidence
is described as captured before current settings; no new session-local direct Undo is invented.
Edited/deleted inputs, sources, requests, changed references and kept results cannot authorize stale
Apply. **Keep result** preserves capture/evidence without applying.

**Compute response plot** is an additional explicit action, not a by-product of Run, selection,
zoom or Open. It samples 41 points over the reviewed range with the installed scalar evaluator,
from the **exact model, effective inputs and interpretation in the reviewed optimization receipt**,
even if the live model has since changed. Current-at-Run, candidate, selected bounds and target are
indicated; out-of-range current values remain in text rather than being drawn inside the bounds.
Dots are checked samples, not a continuous curve, solver evaluation history or a global-optimality
claim. If any sample fails, sampling stops and no partial curve is presented. A keyboard-accessible
point table and selected-point output accompany the SVG. Sampling requests and checked evidence use
the existing document/computation/native closure, not a renderer cache or sidecar. Local reload and
native export preserve them without starting jobs. Creating a new response capture is an ordinary
authored operation; repeating the same capture reuses its request. Viewing retained evidence does
not make a stale optimization candidate applicable.

At most 16 optimization views, one variable, no constraints or new statistics scope, and only
reviewed v3 scalar method families that lower to the bounded numeric DAG are supported. Unrecognized
or native method families are refused rather than approximated. Cards wrap long labels and use
ordinary scrollable measured view frames; keyboard-accessible disclosures reveal controls without
hover. Automated checks cover interaction mechanics, not human ease of use; human usability
evaluation remains unperformed.

## Analyze a reusable model

Choose **Analyze model** on an independent model card. Select a public input/output, an increasing
range in the input's displayed units, and 2–201 points. Create the analysis, then choose
**Compute analysis** explicitly. The selected input is overridden only for the sweep; accepted
instance values/connections stay intact. Other inputs retain their reviewed CSV/public-port sources.

The table and curve share one checked result. Use **Next points**/**Previous points**, a numbered
row button or the curve to inspect the same point. **Captured model and sources** shows the
fixed input values, pinned equations and revision provenance for that result. **Edit analysis settings** can Apply or Preview a
range; compute the preview and **Keep analysis** to freeze its model, sources and result. Revert
discards the preview. Publishing and accepting a model revision makes the live analysis require
computation again while kept analyses retain their earlier meaning.

**Remove analysis** and Undo use the shared history; removing a live analysis preserves its kept
comparisons. Pending settings must be applied, previewed or cancelled before file transitions.
Native files and local recovery preserve checked analyses without running jobs. This initial
adapter supports self-contained models and at most 16 analysis views; see the
[analysis decision](../design/decisions/0036-model-backed-analysis-requests.md).

## Further reading

- [Agent workflow](agents.md): inspect, edit, validate and compute without the browser.
- [Development guide](../development/README.md): checks, implementation boundaries and diagnostics.
- [Interaction design](../interaction-design.md): broader intended behavior, not a list of shipped features.
