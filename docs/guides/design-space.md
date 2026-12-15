# Search a worksheet design space

## Design Explorer

Open **Design Explorer** on the canvas tab bar or choose **View → Design
Explorer**. Choose **New problem** or reopen a saved problem or plot study.
You can select inputs, computed outputs and checks together on the worksheet
first to seed setup. Review the objectives, variable ranges, sample counts
and checks. Give the problem a name and choose **Save problem** at any time.

**Check current design** evaluates the exact active worksheet values, including
values between samples or outside a variable range. Read each case's objectives
and failed checks before spending time on a search. **Search designs** evaluates
the grid. **Adaptive search** explores between grid lines while retaining
all variables and cases, even when the full grid is too large.

The Explorer evaluates the active worksheet scenario. **Edit problem** changes
the grid, objectives, requirements, fixed inputs and stress cases in a preview.
On small screens use **Chart**, **Problem** and **Design** to switch panels.

- **Read a profile.** Each line joins one sample’s variables and scores.
  Higher is better on every objective axis. For a target, the score is the
  absolute error. Hover to preview a line, click to hold it, or focus the
  chart and use the arrow keys. Expand an objective or requirement to see
  which worksheet inputs it depends on. Expand a variable to inspect its
  sampled effect on the primary objective and feasibility.
- **Narrow the choices.** Drag goal handles up or type exact limits. Maximize
  uses a minimum score, minimize uses a maximum, and a target uses a maximum
  error. Scores use the displayed base units. The green bar shows matches
  as a share of the grid. Variable ranges summarize the retained samples,
  without implying that every combination in those ranges works. The Pareto
  list contains matches where no other match improves one goal without
  worsening another. If filters exclude every passing sample, try a suggested
  replacement limit or clear the filters.
- **Jump to a goal.** In the Problem panel choose **Best #** beside an
  objective to inspect the strongest match for that goal under the current
  filters and case. A target uses the smallest absolute error. Set it as
  the reference, then choose the best match for a different objective to
  inspect what changes.
- **Diagnose a failure.** Choose **All cases** to require every check and
  score each objective in its own worst case. Selecting one case changes
  the Explorer matches and frontier to that case alone. **All-case margins**
  and **Keep as design** always consider every case. Expand a margin for
  individual results. If no sample passes, inspect near misses and any
  conflicting checks. Disjoint sampled ranges describe this grid only.
- **Compare and refine.** Choose **Set reference** and pick another sample
  to compare inputs and scores. **Refine around** adds samples near the held
  design, retaining the physical selection and reference. Use **Group
  frontier** or **Group matches** to capture a fixed set of grid points.
  Further filtering leaves the group intact.
- **Save deliberately.** **Save problem** remembers filters, case, held point,
  reference and group. Filters express preferences and never change the checks.
  Use **Save a copy** to try another formulation on the same worksheet.
  **Keep as design** also saves the selected assignments as a named scenario.
  Undo reverts the save together. Removing a problem removes its investigations
  and leaves equations, plots and scenarios intact.
- **Work with a plot.** Choose **Save as problem**, name the copy and save
  to branch from a plot study. The original stays independent. **Save study**
  still writes to the plot and omits filters. **Save with plot** creates a
  linked response plot from a new study with a suitable equation.

For a reproducible agent query, see [Explore a design space](../reference/mcp.md#explore-a-design-space).

## Explore large problems adaptively

In a new or saved problem choose **Adaptive search** in setup, the current
design view or grid results. For a plot study choose **Save as problem** first.
Use this search when intermediate values are meaningful. It treats each
variable as continuous between its bounds, even if the grid has explicit ticks.

1. Start with up to 128 designs. Manifold explores across the bounds and
   concentrates samples around promising results for each objective. Before
   finding a pass, it tries to reduce the observed shortfalls.
2. Select **Boundary** to inspect samples taken between all-case passes and
   failures. This list includes both outcomes, even outside the filters.
   Inspect the requirement margins to see which checks changed.
3. Choose **More samples** to extend the same search. The held design,
   comparison and group remain fixed. Case selection and objective filters
   change the displayed results. The sampler always tests nominal and every
   named case. Expand **Adaptive** for counts and the remaining capacity.
4. Expand a variable to see the widest gap in its sampled values. Narrow
   gaps along each input can still leave many combinations untested. The
   number of passing samples is not a probability of success.
5. **Keep as design** saves the exact variable assignments after checking
   them again across all cases. **Save problem** saves the definition,
   filters and case focus. Adaptive sample numbers, references and groups
   last only for this preview. **Grid search** restores the grid selection.

## Search with uncertainty

Choose **Robust search** in a new or saved problem when your design has to
work under variation. For example, let a search choose a nominal thickness
and give that same input a manufacturing deviation of −0.1 to +0.1 mm.
The bounds constrain the chosen thickness. The tested thickness can extend
beyond them. Model any physical limit explicitly as a requirement.

1. Add uncertain worksheet inputs or use **Import deviations** from a saved
   candidate investigation. Enter offsets in the displayed input units. Each
   range must include zero. These offsets apply after setting the design
   inputs and the case overrides. Plot uncertainty ranges use absolute values
   and stay separate.
2. Set **Draws** and **Seed**. Every design sees the same sampled deviations
   across every case. **Test extremes** also tests every combination of
   endpoints. Each design costs one worksheet evaluation per case for the
   unchanged inputs, each draw and each endpoint combination.
3. Choose **Run robust search**. Each goal uses its own worst score, including
   the largest absolute error for a target. Different conditions can limit
   different goals. The search refines places where the limiting condition
   changes. It also explores broadly and looks for changes in feasibility.
4. Inspect a design. The pass counts summarize worksheet requirements across
   all cases. Expand **Limiting deviations** to see the individual input
   offsets for each draw or corner cited in the inspector.
   A passing design can still miss a goal filter. Where available,
   select a nearby sample that changes the match by varying one input alone.
   These are tested values in the current view. They do not establish a
   continuous tolerance interval.
5. **Keep as design** rechecks the requirements across the full saved stress
   plan, even when viewing a single case. **Save problem** remembers the
   deviations. Choose **Robust search** again to include them on reopening.
   Grid and ordinary adaptive searches still evaluate fixed cases only.

Use the candidate shelf to retest promising designs with fresh draws or
additional deviations. Sampled success cannot establish a reliability
probability or rule out an untested failure between endpoints.

## Find improvements when nothing matches

After an adaptive or robust search, choose **Find improvements** in the
no-match message. Manifold tests one change at a time. It keeps every
requirement, goal limit and case in place, even when you are viewing a
single case. If the current search already has an all-case match, tighten a
goal filter to explore a more demanding target.

- **Lower bound** and **Upper bound** ask what happens if a component can
  reach beyond its current design range. The scan tests the new endpoint,
  leaving every other design input at a sampled value.
- **Lower deviation**, **Upper deviation** and **Both deviations** ask how
  much tighter control over one uncertain input could help. These appear
  in a robust search. The nominal design stays fixed for each retest.
  Verify that a process or measurement can justify the smaller deviations.

Expand **Scan settings** to select inputs or change the maximum bound
expansion. The default is 10% of each variable's span. Set it to zero to
test only deviations. When the scan runs out of evaluations, select fewer
inputs to spend more of the budget on those changes.

Select a result to compare the original and revised worst-case scores and
inspect the exact design inputs. Results with matches appear first, ordered
by the fraction of the original interval changed. This ordering says
nothing about implementation cost. The counts describe only the designs
retested at the displayed change. Smaller changes may also work.

Choose **Try change** to explore the revised problem in a temporary copy.
A fresh search may sample different designs. Choose **Back to original** to
return. To retain the exact example from the scan, choose **Save copy &
design**. This saves a separate problem and scenario together in one Undo
step. Extending a variable replaces its explicit grid ticks with a uniform
grid of the same size. The original problem stays intact.

## Search from a plot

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
4. Open **Ranked**, select a design and choose **Keep as design**. Enter a name and
   choose **Save investigation**. The new scenario contains only the
   chosen variable assignments. The active scenario and nominal
   assumptions stay unchanged. Undo reverts this action together.
5. **Pin to canvas** adds an interactive view. A preview drives linked
   panels inside that view. To save an eligible preview directly, choose
   **Keep as design → Save design**. Reset it before comparing against saved
   worksheet readings outside the view. **Share** exports a snapshot
   with the equations needed to inspect the search offline.

## Explore without leaving the chart

For searches with multiple goals, **Linked** shows the input map and
trade-off plot together. Choose either chart to give it more room.
**Overview** summarizes the search. The charts, case buttons, ranked list
and inspector share a held design.

- **Preview and hold.** Hover over a sample or ranked row. Crosshairs mark
  the same sample on each chart where it is visible. The readout shows
  its status, case outcomes and change from the held design. Moving away
  or pressing Escape clears the preview. The detailed inspector, pinned
  readings and **Keep as design** continue to use the held point.
  Click, tap, drag or use the chart's arrow keys to hold a point. The
  sliders move along sampled inputs and select higher-dimensional slices.
  **Restore** or Escape on a chart returns to the starting coordinates,
  even after refinement. A reference and brushed selection stay intact.
- **Check a case.** Choose a case in the readout to update both charts
  in place. **All** returns to the complete study. For a brushed group
  the current case and all-case counts appear together. The ranking
  and **Keep as design** always require every case.
- **Locate a constraint.** Choose a requirement under **Map color**.
  Green cells meet that check, red cells fail it and gray cells lack
  a resolved margin. Stronger color means a larger distance from zero.
  The readout shows the signed margin in base units. **All** shows the
  smallest margin for that requirement across cases, or an unknown
  margin when any case lacks one. All other checks remain active.
  Choose **Overall result** to return to the objective and failed checks.

The inspector shows **Point**, **Why** and **Ranked** alongside the chart.
Additional panels appear as needed. On narrow screens the readout stays
above the charts and detailed panels follow them.

- **Compare two points.** Choose **Set reference** to hold A. Pick B in
  either chart. **Compare** shows B minus A for inputs, worst-case scores,
  individual case outputs and signed margins. Open a case for its details.
  Swap A and B or clear the reference to start over.
- **Explore a group.** Choose **Brush** and drag a rectangle, or hold Shift
  while dragging. A map selects touched cells in the current slice. A
  scatter plot selects visible dots inside the box. Space toggles the
  focused point in the group. Escape during a drag cancels it. **Selection**
  shows ranges, per-case counts and up to five eligible candidates. Its
  frontier count refers to the whole search. Brushing changes neither
  requirements nor the ranking.
- **Try a fixed input.** Choose **What if**, pick an assumption and drag
  its slider or enter a value in the input's displayed unit. This adds a
  temporary case alongside the original ones and uses the same evaluation
  budget. **Discard trial** restores the earlier search. **Add as case**
  keeps it in the draft. Save the investigation to retain it. Named cases
  do not edit the worksheet or the nominal uncertainty distribution.
- **Explain a failure.** Open **Why** to see the selected point's failed
  checks, unresolved results and the required margin increases. For strict
  inequalities reaching the boundary still fails. The closest passing
  alternative minimizes Euclidean distance using each input's full range
  as its scale. It may be a different design from the primary winner.

If no sample passes, **Why** opens first unless a comparison or group is
already selected. A grid conflict lists case and requirement pairs whose
known failures together cover every sample. Removing any listed pair breaks
that coverage. Other explanations may exist. Disjoint observed passing
ranges can reveal a conflict along an input. A near miss still fails. It
minimizes the largest normalized deficit plus the average per-case sum of
normalized deficits. Each check uses its largest observed deficit as the
scale. Points with missing checks or goals are excluded. These findings
apply to the sampled grid only.

Saving preserves chart, case, map color, reference, group and held point.
Pointer previews are temporary. In a
pinned panel or offline export, navigation and comparisons are local previews.
Use the source investigation to save changes or add a trial. Refinement
remaps existing indices to the same coordinates. A manual grid change
clears the old reference and group.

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
compare them under the same draws. Open **Uncertainty → Ranges and checks** for the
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

Open **Overview** and select a bar under **Passing points by case** to see that case on the map.
Use the case menu to return to **All cases**. Green intensity represents the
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
