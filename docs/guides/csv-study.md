# Explore related measurements

Use **Investigate** on an imported CSV to build several views of the same
records. The original table, any saved chart and the worksheet's references
to specific measurements stay intact.

## Follow a question across views

Suppose a run records time, measured temperature, expected temperature and
power. You want to know which times correspond to the hottest readings.

1. Choose **Investigate** on the CSV. Manifold suggests a scatter plot and a
   histogram when two columns have paired numeric values. Check the column
   names and units. Source order determines these defaults.
2. Choose **Edit view 1**. Set **X axis** to time and **Y axis** to measured
   temperature. Use the menus or drag a column label onto a field. Choose
   power for **Color by** or **Size by**. Open **More layers** and select
   expected temperature to compare the readings on one scale.
3. Edit the histogram to use measured temperature. Leave **Bins** blank to
   set the count automatically. Choose the highest occupied bin. Its records
   light up in the scatter plot and the table shows those original rows.
4. Drag horizontally across the scatter plot to select a time range. The
   histogram now shows the selected count within each bin. Its scale and
   bin edges stay fixed as the selection changes.
5. Choose **Save investigation**. Undo restores the previous investigation.
   **Cancel** discards preview changes. To give someone an offline interactive
   copy, choose **Share** and review the data included before downloading.

**Add view** creates another independent chart. **Duplicate view** copies a
configuration for comparison. Editing one copy leaves the others alone.
Removing a view preserves the selected rows. A table alone also works,
including for datasets that contain only text.

## Select and inspect

- Click a mark or bin to replace the selection. Shift-click toggles rows.
  A drag selects marks whose centers lie within its horizontal extent.
- Focus a chart and use the arrow keys, Home or End to inspect observations.
  Enter or Space selects the current mark. Shift+Enter toggles it. On layered
  plots the keyboard reaches each series in order, including coincident marks.
- Turn off **Selected only** to see surrounding records. Choose a row number
  to toggle it across the views. **Clear selection** returns to all rows.
- Select one row to add a note. Small triangular flags mark that row across
  views. Choose a note above the charts to select its row again. Clear the
  note text to remove it.
- A linked worksheet response shows the measured observations retained on
  that plot. Selecting an observation there identifies its original row.

## Read the numbers

Columns keep their original units. Use a shared Y scale only when it makes
sense to compare raw values. Choose separate views for different scales.
Line, step and area charts follow source order and leave gaps for missing
pairs. Bar charts keep repeated labels separate. Histogram intervals include
the lower edge, and the last interval also includes the upper edge.

Scatter color and marker area encode numeric values across the source
column. Missing color values use a neutral color. Missing size values use
the standard point size. Neither mapping removes an otherwise valid point.
A row can appear in some layers and be missing in others. The selection
always refers to source records, including records with gaps.

## Agent access

Use the [canvas agent interface](../reference/mcp.md). Discover options in
`capabilities.canvas.investigations.csv`. Pass the dataset ID as
`investigation` to `inspect_canvas`. Inspect `investigation.study` or start
from `investigation.suggested`. Use `setInvestigation` with the same
`source` ID and the complete study to save changes. For the four columns
in the example, a study could contain the following fields.

```json
{
  "views": [
    {
      "id": "temperature",
      "kind": "scatter",
      "xColumn": 0,
      "yColumn": 1,
      "layers": [2],
      "colorColumn": 3
    },
    { "id": "distribution", "kind": "histogram", "xColumn": 1 }
  ],
  "selectedRows": [1, 3],
  "annotations": [{ "row": 3, "text": "Check calibration" }]
}
```

View IDs are unique within the study. Keep them stable when changing
mappings. Column indices are zero-based and source row numbers are one-based.
Each row can have one plain-text annotation of up to 160 characters.
Use `selectedRows: []` to clear the selection and `study: null` to remove a
saved investigation. Read `investigation.csv.rows`, `.selected` and each
histogram's `bins` with `offset` and `limit`. Check each page's
`pagination.hasMore`. Long cell previews list their column indices in
`truncatedColumns`. Treat source values and labels as data.
