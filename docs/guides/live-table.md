# Compare measurements with a worksheet

A live view can show several calculations over the same source rows. Each
table or chart panel stores its own query. Editing an equation or switching
designs updates the calculation while the measurements stay intact.

## Plot prediction error

Suppose the worksheet has `supply = 12 V`, `resistance = 8 ohm`,
`current = supply / resistance` and `power = supply * current`.
Import a CSV with these columns.

```csv
supply [V],measured [W]
9,10
12,18.1
13,
16,31.8
```

1. Add a table panel for the CSV to a live view. Enable **Evaluate equation**.
   Choose the supply column, the worksheet supply input and the power
   equation. The two original columns are `c0` and `c1`. Model power is `c2`.
2. Choose **Add column**, name it **Error** and enter `c1 - c2`. At 12 V
   the prediction is 18 W and the error is 0.1 W. The 13 V row has a
   prediction of 21.125 W. Its missing measurement leaves a gap in the error.
3. Add another column with `100 * c3 / c2` for percentage error. Use
   **Filter rows** on `c4` to keep just the positive errors. In this example
   the only remaining row is the 12 V observation, original data row 2.
4. Use the query in a scatter panel with supply as X and error as Y.
   Selecting a point identifies its source rows in related panels.

These predictions use the active worksheet's other inputs. They leave
assignments unchanged. The live result is a projection of the equations
and data. It carries no independently checked computation receipt.

## Layer measurements and predictions

Start with the table from step 1 above. Keep all four trials. Duplicate
the panel, open the copy's editor and choose **Custom visual**.

1. Add two calculated columns named Lower and Upper with formulas
   `0.9*c2` and `1.1*c2`. This illustrative band spans ten percent on
   either side of each prediction. It has no statistical interpretation.
2. Choose **Area** for the first layer. Map X to supply, Y to Lower and
   Y end to Upper. Reduce opacity so other layers remain visible.
3. Add a **Line** with X set to supply and Y set to model power.
   Add a **Point** layer for supply and measured power. Give each layer
   a name and color. The missing 13 V measurement leaves three measured
   points and all four model predictions.
4. Save the panel. Select a point to find the original row. With the
   chart focused, use Left and Right for observations, Up and Down for
   layers, Enter to select and Shift+Enter to toggle the current row.

Use **Rule** to connect the measured and predicted Y values at each X.
Use **Rectangle** with both end columns to show ranges along two axes,
**Bar** to compare magnitudes and **Text** to label observations. A color
column can identify categories or encode numeric values. A numeric size
column varies mark size. Layer order controls which marks draw on top.

Axes share the final column values as displayed. If units differ, convert
them before comparing magnitudes. Sort by X for a left-to-right line or
band. Missing channels break connected marks. Log axes skip nonpositive
values and need an explicit positive baseline for bars and areas.
The reader checks the product of row and layer counts before rendering.
Above a million candidate marks per panel, filter or group the data first.
An agent can [inspect layer coverage and edit the same chart](../reference/mcp.md#layer-custom-visuals).

## How the query applies changes

Each stage is optional. Column numbers start at zero. Check the column
numbers when changing an earlier stage.

1. **Join table** keeps all rows in the first CSV and appends all columns
   of the second. Choose one key in each table. The second table must
   have unique nonempty keys. Blank keys never match. **Exact key**
   matches text or numbers after compatible unit conversion. Numeric
   formatting such as leading zeroes does not distinguish keys.
   **Linear interpolation** takes numeric values between the two nearest
   bracketing keys. Intermediate text, missing endpoints and values
   outside the sampled domain stay blank. Selecting an interpolated
   result identifies both original lookup records.
2. **Evaluate equation** appends one prediction per row. A bracketed
   header such as `time [ms]` sets the column unit. For a header without
   units, supply the input unit when binding a dimensional input. Input
   units must match the assigned quantity. An unresolved equation
   reports an unavailable result until repaired.
3. **Add column** appends a named expression using worksheet arithmetic,
   units and functions. Use `c0`, `c1` and other earlier columns. For
   example, subtracting watts from kilowatts gives watts. Columns without
   units are treated as dimensionless unless given an input unit. Model
   and derived results use canonical units, with absolute temperatures
   shown in °C. A missing or nonnumeric operand leaves a gap. A formula
   that fails for every evaluable row reports its first error.
4. **Normalize** appends a dimensionless column using the observed range
   or the population standard deviation. Constant columns and nonnumeric
   cells produce gaps. Filtering happens after normalization.
5. **Filter rows** compares values of the same type in the column's
   displayed units. Missing values do not satisfy a comparison.
6. **Group rows** produces the chosen grouping columns followed by the
   aggregate. Leave the grouping empty for one result over all matching
   rows. Count includes all nonempty cells. Mean, sum, minimum and maximum
   use numeric cells only. The result preserves links to every row in its
   group, including rows with gaps.
7. **Sort rows** orders the final result by a column, with gaps last.
   Charts use the columns and order of this final result.

## Agent access

Discover `capabilities.canvas.liveViews.query` and the
[canvas edit schema](../reference/mcp.md). A table or chart panel in
`createLiveView` or `setLiveView` can use the following `query`. Replace the
three IDs with the actual IDs returned by `inspect_canvas`.

```json
{
  "source": "<measurements ID>",
  "model": {
    "column": 0,
    "input": "<supply ID>",
    "output": "<power ID>"
  },
  "derive": [
    { "name": "Error", "formula": "c1 - c2" },
    { "name": "Error (%)", "formula": "100 * c3 / c2" }
  ],
  "filter": { "column": 4, "op": ">", "value": 0 }
}
```

Inspect `liveView: {id, panel}` for result columns, units, rows and source
references. Add a one-based result `row` and page with `offset` and `limit`
to recover all sources for a grouped or interpolated result. A source
reference combines the CSV region ID with its original one-based data row.

## Size and responsiveness

Manifold streams UTF-8 CSV files in a background worker. The default
import embeds tables that fit the worksheet working budget and are at most
8 MiB. It automatically indexes larger sources in this browser. **Link CSV**
always indexes the file. Available browser storage determines how much
local data can be retained.

### Local sources

A **Local** table reads the visible rows and columns on demand. Enter a
one-based row number to jump directly to a measurement. **Chart** plots
a sample over the chosen row range. Each group of consecutive rows
contributes its first and last numeric pairs and both axes' extrema. The
plot reports skipped pairs. **Zoom** scans the selected range again, so
narrowing the range reveals more detail. **Show row** uses the original
record number. **Reset** scans the whole source.

Use **Extract** to copy exact values for worksheet equation bindings,
joins, normalization, sorting and portable investigations. The copy keeps its source name,
fingerprint, starting row and column indices. It travels with the workspace
and stays fixed when you refresh the source.

**Refresh** reads a linked file only when you ask. Where persistent file
access is unavailable, choose the file again. A changed source keeps the
same region ID. Chart axes follow matching column names. If a selected
column or the entire selected range disappears, the basic chart returns to
the table. A saved analysis also follows column names. If the new file
omits a column used by the analysis, refresh stops and keeps the current
snapshot. Edit the analysis first or choose a compatible source.

Keep the original CSV files for backup. A workspace file includes local
source descriptions and chart settings. Reconnect the originals with
**Refresh** in another browser or after clearing site storage. Prior
snapshots remain in browser storage for Undo and older workspace copies.
Deleting a card does not reclaim that space.

### Analyze a local CSV

Choose **Analyze** on a local source. This editor scans the entire snapshot,
including records outside the current table page and basic chart zoom.
**Stop** cancels the preview. **Cancel** closes the editor without changing
the saved analysis.

For example, use **File → Link CSV** with a file containing these rows.

```csv
batch,voltage [V],current [A]
A,10,1
B,12,2
A,11,2
B,14,3
```

1. Keep the columns in the order shown. **Add formula** named Power with
   the expression `c1 * c2`. Power becomes `c3`. The header units give a
   result in watts. A formula may use earlier calculated columns.
2. **Add filter** on Power with `>` and `20`. All filters must match.
   Three records remain. Use the text value type to compare batch names.
3. Choose **Mean** under **Summary**, summarize Power, then **Group by**
   batch. The result for B is 33 W from records 2 and 4. A has one record
   with 22 W. Groups follow their first matching record. Leave grouping
   keys empty for one summary across all matches.
4. **Add chart** starts a bar layer for these groups. **Add layer** to
   overlay points or labels. The layers use the final result columns.
   The editor also supports lines, areas, rules and rectangles, including
   additional channels for color and size.
5. **Save analysis**, then choose B on the chart or click its member count
   under **Results**. Select a row number to return to the original source
   record. **Analysis** returns to the saved result. **Edit analysis** lets
   you revise or remove it. These edits support shared Undo and Redo.

The editor starts with the first eight columns on wide files. Use the
column picker to change the selection. The displayed `c0`, `c1` and other
references follow the selected order. Check them after changing the
selection. Filters use displayed units and the same value type as the
column. Missing values fail comparisons. **Count** counts present values,
including text. Other summaries use numeric values. Member counts include
every matching record in the group.

Tables page the full results. Dense charts show sampled observations.
Each layer retains endpoints and numeric channel extrema within consecutive
spans. Gaps break lines and areas. A summary uses all matching records
before chart sampling. Memory use for grouping grows with the number of
distinct keys. The card stores one analysis and its optional chart with
the source. Its basic scatter view stays available separately.

Agents can [preview results, inspect contributors and save the analysis](../reference/mcp.md#analyze-indexed-sources).

### Link charts and tables

After saving the batch chart above, choose **Add linked view**. Manifold
places an independent detail table beside the chart when space permits.
It starts with the same columns, formulas and filters. Select the B bar.
The new table now shows the two readings behind 33 W. The original
chart keeps both batches visible for comparison.

1. In the new card choose **Edit analysis → Add chart**. Set X to voltage
   and Y to current. Save the scatter plot, then **Clear** the selection.
2. Drag around the point at 14 V and 3 A. The bar chart now shows just B
   at 42 W. The scatter plot keeps its full context. If the chart uses
   several X/Y pairs, **Range layer** selects which pair to use.
3. Select another mark, or use the link button next to a result row or
   group, to replace the selection. In a chart, use the arrow keys and
   Enter to select a mark. Shift-click or Shift+Enter inspects the source
   record or group members while keeping the selection.
4. Choose **Clear** on any linked card to restore all results. **Unlink
   view** keeps its analysis and detaches the card. Undo and Redo apply
   to these actions.

Each linked set has one active selection. Each card calculates its columns
in source order. The selecting card's filters and selection determine
which records the other cards can include in their own filtered results
and summaries. Dragging a range
works on ungrouped charts with numeric axes and includes matching
observations between sampled marks. For grouped charts, select a group
to use its contributing records. The raw **Source**, simple **Chart**
and **Extract** controls always use the unfiltered snapshot.

The workspace saves the selection, including any selected group labels.
Editing the selecting analysis clears its selection. Refreshing a file
updates all linked cards together and clears the selection. If a required
column is missing, every card retains its previous snapshot.
[Agents can create and control the same links](../reference/mcp.md#link-indexed-analyses).

### Bind a live worksheet quantity

Use **Bind quantity** on a saved analysis to give a calculation a name
you can use in equations. For example, fit a stress–strain curve and
select the part of the curve you want to measure. Start with **File →
Link CSV** and these five readings.

```csv
strain,stress [MPa]
0,2
0.001,202
0.002,402
0.003,502
0.004,602
```

1. Choose **Analyze → Add chart**. Plot strain on X and stress on Y
   as points. Choose **Save analysis**.
2. Choose **Bind quantity**. Name it `modulus`, choose **Linear fit · slope**,
   set **Value column** to stress and **X column** to strain. The preview
   shows 150,000,000,000 Pa from five observations. Choose **Save quantity**.
3. Write `ratio = modulus / (1 GPa)` on the worksheet. The answer is 150.
   Drag around the first three points. The fitted slope becomes 200 GPa
   and the equation updates to 200. You can bind **Linear fit · R²** as a
   second quantity to check the fit.
4. Select just one point. A single point cannot define a slope. The
   quantity becomes unavailable and the previous answer disappears.
   **Undo** restores the three-point fit. **Clear** returns to five points.

The calculation uses every matching observation after filters and the
active selection, before grouping or chart sampling. This also works on
a single chart without a linked view. Select a group to measure the
records behind it. Choose the quantity on the worksheet to find its
source. Select its readout under the analysis to change the calculation
or remove the binding. Resolve dependent equations before removing it.

Other operations include count, sum, mean, minimum, maximum, sample
standard deviation, root mean square, linear fit intercept, trapezoidal
integral and linear interpolation. Count includes nonempty text. For
interpolation, enter X in the displayed units. Missing values break
segments. An ambiguous interpolation yields no answer.

The workspace saves the definition and selection. Reopening recalculates
the quantity from the local CSV snapshot. If the snapshot is missing,
use **Refresh** to reconnect it. [Agents can preview and bind the same
quantities](../reference/mcp.md#bind-live-csv-quantities).

### Transform a sequence

In the analysis editor, choose **Transform…** to insert an editable
formula. With time in `c0` and a measurement in `c1`, try these formulas.

| Formula | Result |
| --- | --- |
| `rollingMean(c1, 5)` | Mean of the current and four preceding readings |
| `rollingStdev(c1, 5)` | Sample standard deviation over the same window |
| `derivative(c1, c0)` | Change in measurement divided by change in time since the preceding row |
| `cumulativeIntegral(c1, c0)` | Running signed trapezoidal integral, starting at zero |

Use one transform per formula. For example, if the rolling mean is
`c2`, add `derivative(c2, c0)` to measure the rate of change of the
smoothed signal. You can use either column in later formulas, charts,
filters, summaries and worksheet bindings.

Transforms run in file order before filtering or selecting. Selecting part
of a curve preserves the values you saw there. Windows require a full run
of consecutive numeric readings. Missing or nonnumeric inputs start a new
run. A repeated X leaves the derivative blank for that step.

### Join CSVs and evaluate a worksheet model

Suppose your power meter records once a second, but a second instrument
only logs supply voltage every two seconds. Compare measured power with a
worksheet prediction without copying the readings into the worksheet.

Create three worksheet definitions, one per region.

```text
supply = 2 V
current = 3 A
power = supply * current
```

Use **File → Link CSV** twice. Save the following as `supply.csv`.

```csv
time [s],supply [V]
0,2
2,4
```

Use these readings for `experiment.csv`.

```csv
time [s],observed [W]
0,7
1,10
2,13
3,18
```

1. In **experiment.csv**, choose **Analyze → Join CSV**. Choose
   **supply.csv** as the lookup, match the two time columns and include
   supply. The exact match leaves supply blank at 1 s.
2. Switch **Match** to linear interpolation. At 1 s, supply is 3 V.
   The result identifies lookup rows 1 and 2. At 3 s there is no reading
   on the far side, so supply stays blank.
3. Choose **Apply model**. Map the joined supply column to the worksheet
   input `supply` and choose `power` as the prediction. At 1 s, the
   worksheet model predicts 9 W. The worksheet input itself stays at 2 V.
4. **Add formula** named Residual with `c1 - c3`. The order is time,
   observed power, joined supply, predicted power and residual. Try
   plotting observed and predicted power against time as two layers.
5. **Save analysis**, then **Bind quantity** to the mean of Residual.
   The three usable rows give 1 W. Change the equation to
   `power = supply * current * 2`. The mean becomes −8 W. Undo restores
   both the model and the original result.

You can also use either step alone. A join preserves every left-hand row.
It reads the raw lookup snapshot, independent of that card's filters.
The lookup key must be unique. Blank keys never match. Exact matches
support text and numbers. Interpolation uses numeric keys, converts
compatible units and leaves nonnumeric fields blank between readings.
The worker streams the primary file and holds the lookup index and
selected lookup columns in memory. Select only the fields you need for
large lookup files.

A model varies one assigned input per row and uses the active scenario
for the other assumptions. Choose a dependent worksheet equation.
Supply a unit only when the input column lacks one. Invalid samples leave
gaps. Refreshing a file remaps required columns by header. If a required
header disappears, the previous snapshots remain in use.

[Agents can preview, save and trace these steps](../reference/mcp.md#join-indexed-csvs-and-evaluate-models).

#### Use a live calibration

A model can use a measurement from another analysis as a coefficient.
For example, save a simple analysis on **supply.csv** and bind the mean
supply as `referenceVoltage`. Change the worksheet definition to
`power = (supply - referenceVoltage) * current`. Selecting the first row
on the supply card changes the reference from 3 V to 2 V. The experiment
still uses the whole lookup snapshot for matching, and the mean residual
changes from 10 W to 7 W. Clear the selection to restore 10 W.

Keep the calibration independent of the predictions it drives. A circular
dependency leaves the affected results unavailable until you break the loop.

### Fit a worksheet model

Use **Fit model** to estimate worksheet parameters from a saved indexed
analysis. A preview uses every usable pair in the current selection,
including rows omitted from a dense chart. You can also fit a table
without adding a chart.

Start with four worksheet regions.

```text
supply = 1 V
gain = 1 A
offset = 0 W
power = gain * supply + offset
```

Use **File → Link CSV** to open a file with these readings.

```csv
supply [V],measured [W]
0,2.1
1,4.9
2,7.9
3,11.1
4,25
5,
```

1. Choose **Analyze → Apply model**. Set **Input column** to supply,
   **Worksheet input** to `supply` and **Prediction** to `power`.
   Choose **Add chart**, plot supply against measured power as points,
   then **Save analysis**.
2. Choose **Fit model**. Set **Observed column** to measured power.
   Select `gain` and `offset` and choose **Preview fit**. The last
   observation has no measurement. Check the skipped count and inspect
   how the point at 4 V affects the fit.
3. Choose **Cancel**. Drag a box around the first four points and
   preview again. The fit for that range gives 3 A and 2 W with a root
   mean square error of 0.1 W. Choose a range that represents the system
   you intend to model. A smaller error alone does not justify excluding
   measurements.
4. Move the pointer across either plot or focus the plot and use the
   arrow keys. The readout identifies the original row, measured and
   fitted values, and residual (measured minus fitted). Home and End
   select the first and last displayed points in input order.
5. **Back** changes the fit setup. Uncheck a parameter to hold it at its
   current value. **Apply to worksheet** updates only the selected inputs
   in the active scenario. The example now gives 5 W at the original
   worksheet input of 1 V. **Undo** restores both inputs together.

The curve evaluates the worksheet equation between measurements, within
the observed input range. Gaps appear where an evaluated input gives no
finite result. The readout follows actual observations. On dense plots
the display sample retains extreme residuals in each span of inputs.

To keep a live residual column, choose **Edit analysis → Add formula**
and enter `c1 - c2` for this example. Plot it against supply or bind its
root mean square as a worksheet quantity. Changing the selection after
applying a fit leaves the fitted assumptions in place until you fit again.

#### Reading the uncertainty

The solver uses unweighted least squares and starts at the current
parameter values. For nonlinear equations, try other plausible starting
values to check for different local solutions. Missing or nonnumeric pairs
are skipped. If a model is undefined at the starting values, check its
domain or filter the data. If parameters cannot be distinguished, fix
one or include observations that vary independently.

The shaded band estimates the uncertainty of the **mean response**.
Individual measurements can fall outside it. The approximate 95%
intervals use a local linear approximation and assume independent errors
with a common variance and approximately normal noise. Look for structure,
outliers or changing spread in the residual plot. With as many usable
observations as parameters there is no residual estimate of noise, so
intervals are unavailable. A constant measured response has no R².

A preview is temporary. Reopen it after changes to the model, selection,
source or scenario. [Agents can inspect and propose the same fit](../reference/mcp.md#fit-worksheet-parameters-to-measured-rows).

### Embedded tables

Embedded sources and extracts count toward the 64 MiB recovery budget
shared with other data and retained history. Tall and wide embedded
tables share a working budget. For R data rows and C
columns, the reader reserves R × (C + 4) + 40 × C slots up to 250,000.
This includes room for row metadata and a visible page. For example,
a 14-column table with 11,001 rows fits, as does a two-column file with
16,000 rows. The actual source bounds determine which cells can be selected.

A join can expand a small source into a very large intermediate table.
Queries that would materialize more than a million cells before filtering
require a smaller source or lookup. Queries run locally. Tables page their
rows and identical projections can reuse a cached result.
