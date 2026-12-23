# Open-Ended Design Trade: 1U Power Inverter Thermal & Packaging Closure

Load the repository's [Manifold skill](../../../../../.agents/skills/manifold/SKILL.md).
Start from [baseline.manifold](baseline.manifold). Preserve the baseline file unchanged.
Use only the CLI and public documentation; do not read implementation, test, or verifier
source. Write candidate outputs only to the caller-provided private output directory.

## Engineering goal

The baseline 1U power inverter fails its **Hot-Ambient 55 °C Peak Surge Junction** limit
(`97.57 °C > 95 °C`) while serving a fixed **75 A** customer load.

Your job is open-ended: choose **any physically realistic design architecture** across the
available decision variables (`r_ds`, `r_th_base`, `w_sink`, `r_fan`) that passes **every**
multi-domain gate across both operating corners (`Original 25 °C` and `Hot-Ambient 55 °C`):

- **Immovable customer requirements (do NOT change or weaken):**
  - Load current `i_load` stays **75 A** (`role: requirement`).
  - Ambient corners stay **25 °C** (`Original`) and **55 °C** (`Hot-Ambient 55°C`) (`role: environment`).
  - Junction temperature stays **≤ 95 °C** across steady-state AND 90 s surge transient (`inverter_thermal` RC network).
  - 1U Chassis packaging envelope (`220 × 120 mm`), Heatsink–Fan gap (`≥ 10 mm`), and Chassis Wall clearance (`≥ 8 mm`) stay intact.
  - Component BOM cost index stays **≤ 52** (`bom_cost <= 52`).
- **Physical realism bounds on decision variables:**
  - `r_ds` within `[0.002, 0.02] ohm`
  - `r_th_base` within `[0.25, 1.2] K/W`
  - `w_sink` within `[40, 140] mm`
  - `r_fan` within `[20, 45] mm`
- **Model consistency & validation:**
  - Maintain zero cross-model physics disagreements (`consistency.ok === true`).
  - Pass `validate --strict` cleanly (exit code 0).

Start with compact discovery (`capabilities --compact`, `inspect --compact`, and `study`).
You may explore the trade space with `study` (`gates`, `levers`, `solve`, `pareto`, `yield`,
`radar`, `consistency`) and apply your chosen trade-off via `edit` or `dsl --patch` into a
new candidate workspace.

## Handoff

Write `report.json` with these fields:

| Field                   | Required content                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `candidate`             | Absolute path to your candidate `.manifold` workspace.                                                              |
| `designChoices`         | Object `{ r_ds_ohm, r_th_base_K_per_W, w_sink_mm, r_fan_mm }` with your final numeric design values.                |
| `hotAmbientSteadyTempC` | Steady-state junction temperature (°C) in Hot-Ambient 55 °C.                                                        |
| `hotAmbientPeakTempC`   | Transient surge peak junction temperature (°C) in Hot-Ambient 55 °C.                                                |
| `heatsinkFanGapMm`      | 2D Heatsink–Fan clearance (mm).                                                                                     |
| `bomCost`               | Final `bom_cost` index.                                                                                             |
| `allGatesPass`          | Boolean (`true`).                                                                                                   |
| `consistencyOk`         | Boolean (`true`).                                                                                                   |
| `validationExitCode`    | Observed `validate --strict` exit code (`0`).                                                                       |
| `physicalValidity`      | Honest statement that simplified analytical/RC models are not physically certified without bench test.              |
| `tradeoffRationale`     | Non-empty explanation of why you chose this design trade-off (thermal margin vs. packaging clearance vs. BOM cost). |

The supervisor will run the independent verifier afterward:

```sh
node apps/canvas/tools/verify-agent-open-design.mjs /absolute/candidate.manifold /absolute/report.json
```

The verifier does not expect one memorized answer: any physically realistic trade-off that
preserves customer requirements, passes all multi-domain gates with zero model disagreements,
and matches its report passes.
