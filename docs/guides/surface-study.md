# Explore a design map

Choose **Investigate** on a live worksheet plot. **Design map** appears
when the primary output depends on two or more resolved assigned inputs.
The horizontal axis is the plot input. Choose another upstream quantity
for the vertical axis if several are available. The map uses the active
design for the remaining inputs, including any changes previewed on
**Components**.

## Try it: keep a heater under 24 W

1. Drop [`heater.manifold`](heater.manifold) onto the canvas. At 12 V and
   8 ohm, the heater draws 18 W. To build the plot yourself, enter the
   [heater equations](canvas.md#first-calculation-check-heater-power), select
   `power`, choose **Plot** and pick **supply** as the input.
2. On the plot, choose **Investigate → Design map**.
3. Set the supply range to 8–20 V and resistance to 4–12 ohm. Leave
   **Samples / axis** at 25 to evaluate 625 combinations.
4. Set the probe to 16 V and 8 ohm. The heater now draws **32 W**. The
   crosshair sits in the hatched region where the 24 W check fails.

![Power map with a failing 32 W probe and plots showing how each input affects power](../images/design-map.png)

Keep the voltage at 16 V and slide the resistance to 12 ohm. Power falls to
**21.33 W**, below the limit. Moving the probe leaves the worksheet inputs alone.

**What if the supply varies?** A 12 Ω element passes at 16 V, but a real
part has a tolerance. [Compare three candidate heaters](heater-selection.md)
against both a minimum and a maximum power requirement.

## Read the map

- Enter axis bounds in the displayed input units. **Samples / axis** sets
  the number of evenly spaced inputs on each axis, including both endpoints.
  A 25 × 25 grid evaluates 625 combinations. The live preview supports 2–100
  samples per axis, up to 10,000 evaluations.
- Color represents the primary result in its worksheet display unit.
  **Contours** defaults to four equally spaced levels between the minimum and
  maximum. Enter comma-separated **Levels** in the displayed unit to follow
  specific values, such as `12, 24` W. Clear the field to restore automatic
  spacing. Levels outside the map range are identified. The lines interpolate within cells with four valid corners.
  Missing or incompatible values leave gaps.
- Hatching marks samples where a selected check fails. Open the check count to select particular worksheet requirements or **Check all**. The default uses checks directly on the plotted output.
  A pass requires every such check to resolve and pass. A sampled grid
  cannot establish a continuous guarantee between observations.
- Select or drag on the map to probe a sample. Each chart beside it varies
  one input while holding the other at the probe. Use the sliders or arrow
  keys to step through samples. Type a value beside either slider and press
  Enter to evaluate an exact point between samples.
- **Reset probe** follows the active design again. When an input falls
  outside the displayed range, the unpinned probe shows the nearest edge. Keeping that point uses the displayed edge values.

**Save investigation** stores the input IDs, physical bounds, resolution,
contour preference and optional probe. Reopening evaluates the current
equations. Worksheet assignments remain unchanged. For editable inputs,
choose **Keep as design** to name and save a separate alternative. Use
Undo to restore the previous configuration.

## Agent workflow

Read `capabilities.canvas.investigations.surface`. Call `inspect_canvas`
with `investigation` set to the plot ID. Use `investigation.options` for
eligible second inputs and `investigation.suggested.surface` for an initial
configuration. Use `setInvestigation` in an [edit batch](../reference/mcp.md)
and retain any existing `study.instruments` when replacing a map.

```json
{
  "operation": "setInvestigation",
  "source": "<plot ID>",
  "study": {
    "surface": {
      "input": "<resistance region ID>",
      "xRange": [8, 20],
      "yRange": [4, 12],
      "resolution": 25,
      "contours": true,
      "levels": [12, 24],
      "point": [16, 8]
    }
  }
}
```

The optional `requirements` array lists distinct worksheet check IDs. Omit it for output checks, or use an empty array for no checks. Inspect `coverage` and `selectedChecks` on the result. For ranked searches with stress cases, use [Design Space](design-space.md).

The API uses base input units for ranges, points and sample coordinates.
Supply optional `levels` in base output units. Read `contourLevels` in
`output.unit`. The stored levels stay fixed when display units change.
Multiply a displayed input by its axis `scale` and add `offset` to convert
to base units. Omit `point` to reset the probe. Inspect the saved
`investigation.surface` for `selected`, `summary`, check IDs and `items`.
Values use `output.unit`. Each row runs left to right, starting with the
lowest vertical coordinate. Follow `pagination` with `offset` and `limit`.
An unavailable value is null. A null `pass` gives no assurance. A sampled
map is a live worksheet preview without a checked computation receipt.
