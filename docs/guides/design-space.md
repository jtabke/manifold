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

## Fixed inputs and constants

Expand **fixed inputs** under the variable controls. Mark a unit conversion
or other fixed number as a constant to keep it out of variable and case
menus. This role belongs to the search. The original worksheet remains
editable. Clear the mark to use that input again. An input used in a case
becomes eligible once you remove its overrides.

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
requirements are added. Equal scores preserve grid order. Sensitivity
reports the largest observed objective span as one variable changes
over its range with the others fixed, and how often adjacent resolved
samples change the all-case verdict. These depend on the chosen bounds
and spacing. The failure counts can overlap.

The bounded worksheet preview evaluates the Cartesian product, including
both endpoints. Up to 10,000 point–case pairs and 100,000 individual
check evaluations are supported per preview. Reduce sample counts or
narrow the study before refining the region of interest. The search
cannot exclude solutions between samples or establish a global optimum.
Case counts carry no probability interpretation. These are worksheet
projections without checked solver receipts or physical certification.

For file authoring see the [CLI reference](../reference/cli.md). For the
live canvas see [Design Space in MCP](../reference/mcp.md#search-a-design-space).
