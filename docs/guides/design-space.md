# Search a worksheet design space

On a live response plot choose **Investigate → Design space**. Choose an
objective, assign ranges to the inputs you want to vary and select the
worksheet requirements that matter. Choose **Search designs**. The first two
variables form the map. Reorder them or use the slice controls for other
variables. A single variable works too.

For example, define these worksheet regions and plot power against supply.

```text
supply = 12 V
resistance = 8 ohm
ceiling = 24 W
current = supply / resistance
power = supply * current
power <= ceiling
current <= 1.2 A
```

1. Maximize power. Set supply to 8–20 V and resistance to 4–12 ohm with
   five samples on each axis. Select both requirements. Six of the 25
   points meet both checks. Looking at power alone would admit eleven.
2. Choose **Edit search → Add case**. Name it Derated and set ceiling to
   10 W. Search again. Three points pass in both cases. The highest
   sampled qualifying output is 8 W at 8 V and 8 ohm.
3. Compare nominal and derated samples using the case selector. The map
   changes while the ranking continues to require every case. Choose a
   point or use arrow keys on the map. Expand a case to see the signed
   margins. A negative margin fails. At zero, strict comparisons fail and
   inclusive comparisons pass. Unresolved checks cannot qualify a point.
4. Select a ranked design and choose **Keep as design**. Enter a name and
   choose **Save investigation**. The new scenario contains only the
   chosen variable assignments. The active scenario and nominal
   assumptions stay unchanged. Undo reverts this action together.
5. **Pin to canvas** adds an interactive view. A preview drives linked
   panels inside that view. To save an eligible preview directly, choose
   **Keep as design → Save design**. Reset it before comparing against saved
   worksheet readings outside the view. **Share** exports a snapshot
   with the equations needed to inspect the search offline.

## Explore the trade-offs

In the example above choose **Edit search → Add objective**. Keep maximizing
power and minimize current. Select **Search designs**. Each dot on the
trade-off plot is a sampled design. Highlighted designs form the Pareto
frontier. No eligible sample improves one of their goals without making
another worse. Equivalent designs stay selectable. A target uses distance
from the target. Each goal uses its own worst case, which can differ from
the other goals' worst cases.

Click a dot to select it on the input map and see its exact margins.
Use the left and right arrows to walk the frontier and up and down to
explore the visible dots. With three or more objectives, choose any pair
of axes. All objectives still participate in the comparison. **All passing**
includes dominated alternatives. The first goal orders that list, with
later goals breaking ties in order.

If no point qualifies, choose **Explore nominal** when available or select
a case above the plot. The chart and map then show that case alone. The
point details, ranked list and **Keep as design** still enforce every case.
Switch back to **All cases** to see trade-offs across the entire study.

## Add detail without losing earlier points

**Refine search** adds midpoints near frontier designs and boundaries
between passing and failing points. If nothing passes, it favors smaller
shortfalls scaled by the largest observed shortfall for each check.
Wider intervals receive more weight. **Refine near point** subdivides
intervals touching the selection. Each action adds coordinates along
whole axes so every slice stays available. Both retain the selected
inputs and all the old coordinates. Point numbers can change.

Repeat while useful and within the preview budget. **Edit search → Use
even spacing** redistributes the current sample counts uniformly. Editing
an individual axis resets spacing on that axis. Saving the investigation
stores the coordinates. Reopening recalculates the same locations even if
the worksheet has changed.

## Test the selected point under uncertainty

Choose **Add uncertain input** for a fixed input. Set the bounds, sample
count and seed. For the heater, vary ceiling from 4 to 12 W. At 8 W,
16 of 32 stratified draws meet the power check. Select other points to
compare them under the same draws. Open **Ranges and checks** for the
assumptions and failure counts.

Each input is independently uniform on the specified interval. One random
draw per equal-width bin and an independent shuffle per input give a Latin
hypercube sample. Sampling starts from nominal inputs. Named stress cases
are evaluated separately. The displayed share is conditional on this input
model. It does not measure field reliability or affect eligibility.
P5, median and P95 are interpolated percentiles of each resolved output,
including draws that fail checks. Unresolved draws stay visible.

## Fixed inputs and constants

Expand **fixed inputs** under the variable controls. Mark a unit conversion
or other fixed number as a constant to keep it out of variable, case and uncertainty
menus. This role belongs to the search. The original worksheet remains
editable. Clear the mark to use that input again. An input used in a case
becomes eligible once you remove its overrides and uncertainty range.

## Reading the results

Select a bar under **Passing points by case** to see that case on the map.
Select it again to return to **All cases**. Green intensity represents the
objective for passing points, or worst absolute error for an all-case target
search. Red intensity represents the share of failed checks, so a region
where every point fails can still show different failure patterns. Gray
marks unresolved samples. The plot shows one slice and the bars cover
the entire grid. Inspect the point details for exact verdicts and margins.

A case is a set of changes to fixed worksheet inputs. Every case starts
from the active worksheet independently. Multiple overrides in one case
are simultaneous. Add an explicit combined case to test simultaneous
changes. A search always includes the nominal case. The search ignores
unsaved previews from other investigation tabs. Changes to worksheet
assignments or equations update the results when viewed.

A minimum objective ranks by the largest value across cases, a maximum
by the smallest, and a target by the largest absolute error. An empty
requirement list ranks all resolved objectives. No implicit engineering
requirements are added. Equal score vectors preserve grid order. Sensitivity
reports the largest observed objective span as one variable changes
over its range with the others fixed, and how often adjacent resolved
samples change the all-case verdict. These depend on the chosen bounds
and spacing. The failure counts can overlap.

The bounded worksheet preview evaluates the Cartesian product, including
both endpoints. Up to 10,000 point–case pairs and 100,000 individual
check evaluations and 100,000 objective readings are supported per preview.
Uncertainty has a separate budget of 2–10,000 draws and 100,000 readings
each for varied inputs, checks and goals. Reduce sample counts or
narrow the study before refining the region of interest. The search
cannot exclude solutions between samples or establish a global optimum.
Case counts carry no probability interpretation. These are worksheet
projections without checked solver receipts or physical certification.

For file authoring see the [CLI reference](../reference/cli.md). For the
live canvas see [Design Space in MCP](../reference/mcp.md#search-a-design-space).
