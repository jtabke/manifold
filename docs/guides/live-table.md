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

Use **Extract** to copy exact values for equations, joins, filters, layered
charts and other worksheet operations. The copy keeps its source name,
fingerprint, starting row and column indices. It travels with the workspace
and stays fixed when you refresh the source.

**Refresh** reads a linked file only when you ask. Where persistent file
access is unavailable, choose the file again. A changed source keeps the
same region ID. Chart axes follow matching column names. If a selected
column or the entire selected range disappears, the card returns to the
table. An invalid refresh leaves the prior version untouched.

Keep the original CSV files for backup. A workspace file includes local
source descriptions and chart settings. Reconnect the originals with
**Refresh** in another browser or after clearing site storage. Prior
snapshots remain in browser storage for Undo and older workspace copies.
Deleting a card does not reclaim that space.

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
