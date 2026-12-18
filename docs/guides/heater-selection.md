# Which heater should we order?

A test fixture needs **16–24 W of electrical heating power**. The supply is
nominally 16 V but can deliver 15–17 V. The supplier offers 12 Ω, 13 Ω and
15 Ω elements, each with ±5% resistance tolerance. Which one should go on the
prototype parts list?

At nominal voltage and resistance, **all three pass**. The choice depends on
what happens away from nominal.

![The design map shows the 12 Ω option exceeding 24 W and the 15 Ω option falling below 16 W. The 13 Ω option passes both extremes.](../images/heater-selection.gif)

## Try the decision in Manifold

1. [Run Manifold](../../README.md#run-locally) and drop [heater-selection.manifold](heater-selection.manifold)
   onto the canvas. The worksheet calculates current and power and checks both limits.
2. Hover over the power plot and choose **Investigate → Design map**. The saved
   map samples 41 voltages and 41 resistances. The clear band between the two
   contours meets both checks. Hatched areas miss at least one.
3. In **Probe**, set **supply** to `17` and **resistance** to `11.4`. That's a
   12 Ω part at −5%. It draws **25.35 W**. Look at the failed upper check.
4. Try `15` V and `15.75` Ω. The 15 Ω part at +5% draws **14.29 W**.
   Switching to the highest resistance solves one problem but creates another.
5. Test the 13 Ω part at both extremes below. The crosshair stays inside
   the band at both points. **Cancel** leaves the starting worksheet intact.

The probe takes **actual resistance**, not the part's nominal rating. To
recreate the map, set supply to 14–18 V, resistance to 10–17 Ω, **Samples / axis**
to `41` and **Levels W** to `16, 24`. The extra range gives context outside the
specified supply limits.

## Check the decision independently

For a constant resistance, `power = supply² / resistance`. Power rises with
voltage and falls with resistance. That tells us exactly which two corners
matter, without assuming the sample grid caught every possible failure.

| Nominal part | At 16 V, nominal resistance | Lowest power: 15 V, +5% resistance | Highest power: 17 V, −5% resistance |
| --- | ---: | ---: | ---: |
| 12 Ω | 21.33 W | 17.86 W | **25.35 W — high** |
| 13 Ω | 19.69 W | 16.48 W | 23.40 W |
| 15 Ω | 17.07 W | **14.29 W — low** | 20.28 W |

**Take the 13 Ω part to the bench.** At 15 V and 13.65 Ω it clears the
minimum by just **0.48 W**. At 17 V and 12.35 Ω it stays **0.60 W** below the
maximum. Those margins give the next test a purpose: measure voltage at the
element and resistance over its operating temperature range.

This example assumes the ±5% bound holds in operation. A room-temperature
manufacturing tolerance alone doesn't establish that. Electrical power also
doesn't predict fixture temperature without a thermal model.

## Change the brief

What if the supply can sag to **14.5 V**? Leave resistance at 13.65 Ω and move
the voltage probe. The result falls to **15.40 W**. Now even the shortlisted
part misses the minimum. Before ordering, revisit the supply specification or
ask for a tighter resistance tolerance.

For more variables, [search a design space under uncertainty](design-space.md#search-with-uncertainty).
To practice comparing predictions and test data, [investigate a separate simulated heater run](csv-study.md).
