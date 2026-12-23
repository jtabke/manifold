# Blank-Canvas Usability Study Kit

This turnkey protocol runs a 40-minute usability study with an engineer
unfamiliar with Manifold starting from an empty canvas. It operationalizes the
[First usability study](../ecosystem-and-roadmap.md#first-usability-study) and
[Decision gate](../ecosystem-and-roadmap.md#decision-gate) with realistic
engineering tasks, analytical reference answers, a starter CSV, an agent parity
check, an observation log template, and a pass/blocker scoring rubric.

Treat a 3–5 participant cohort as directional engineering evidence rather than a
statistical productivity claim.

## Pre-session facilitator checklist

1. **Fresh environment**: Start a clean browser profile (or cleared origin
   storage) at the blank canvas URL so no prior workspaces or preferences leak
   into the session. Prepare a second clean browser profile for the Task 3 file
   handoff check.
2. **Starter data**: Save the `heater-bench.csv` block below to the
   participant's desktop or downloads folder.
3. **Recording and timing**: Start screen recording and think-aloud audio (with
   consent). Keep a stopwatch and a copy of the observation log open.
4. **No product tour**: Do not demonstrate gestures, name keyboard shortcuts, or
   point out toolbar buttons before the participant tries.
5. **Hint discipline**: Wait at least **45 seconds** of genuine impasse before
   offering a hint. Record the exact timestamp and hint tier:
   - `H0` — Completed unaided.
   - `H1` — Conceptual nudge without naming a control (e.g., *"You can drag or
     click from the measurement value"*).
   - `H2` — Control-level hint (e.g., *"Look in the Insert menu for CSV"*).
   - `H3` — Facilitator intervention required to unblock the remaining tasks
     (counts as task failure / potential `P0` blocker).
6. **Matched comparison (optional)**: If running the comparative arm from the
   [roadmap](../ecosystem-and-roadmap.md#first-usability-study), alternate
   whether Manifold or the participant's familiar tool comes first across
   participants, using the same CSV and analytical checks.

## Starter measurement file (`heater-bench.csv`)

Provide this 6-row bench dataset verbatim. Row 5 intentionally omits `delta_T`
to test missing-observation handling and provenance clarity.

```csv
power [W],delta_T [K],case_temp [degC],note
10,18.2,43.2,Nominal bench
15,27.1,52.1,Mid load
20,36.4,61.4,Continuous rating
25,45.8,70.8,Peak bench
30,,80.0,Thermocouple dropout
35,64.1,89.1,Overstress test
```

## 40-minute facilitator script

| Window | Segment | Facilitator goal |
| --- | --- | --- |
| `00:00–05:00` | Intake & think-aloud warm-up | Explain that we are testing the tool, not the engineer. Ask them to narrate expectations, surprises, and confusion aloud. Confirm they see a blank canvas. |
| `05:00–15:00` | Task 1: Blank-canvas authoring | Observe cold-start math entry, units, note authoring, unfinished-equation recovery, and requirement checking. |
| `15:00–25:00` | Task 2: Measurements & provenance | Observe CSV import, linking a specific row into math, unit consistency, and interpretation of missing data. |
| `25:00–35:00` | Task 3: Exploration, corners & handoff | Observe parameter variation, corner-case comparison, Undo/Redo, result-to-source tracing, and fresh-profile `.manifold` reopen. |
| `35:00–40:00` | Debrief & mental-model check | Ask what felt natural, what broke their expectation, and optionally run the 5-minute agent parity check below. |

---

## Engineering tasks and analytical reference answers

Read each prompt verbatim as an outcome goal. Do not paraphrase with UI labels.

### Task 1 — Blank-canvas calculation, unfinished edit, and check (10 min)

> **Participant prompt**: *"You are checking the junction temperature of a
> power module on a cold plate. Ambient temperature is 25 °C, baseline power
> dissipation is 20 W, and thermal resistance is 2.2 K/W. Add a short note
> stating your steady-state assumption, calculate the junction temperature, and
> add a check that junction temperature stays at or below 85 °C. Midway through,
> start writing a thermal margin equation, leave it unfinished while you check
> the result at 30 W, then come back and finish the margin equation."*

**Analytical reference answers**:

| Quantity | Formula | Baseline (`P_loss = 20 W`) | Peak (`P_loss = 30 W`) |
| --- | --- | --- | --- |
| `T_amb` | `25 degC` | `25 °C` (`298.15 K`) | `25 °C` (`298.15 K`) |
| `R_th` | `2.2 K/W` | `2.2 K/W` | `2.2 K/W` |
| `T_j` | `T_amb + P_loss * R_th` | `69 °C` (`342.15 K`) | `91 °C` (`364.15 K`) |
| Check | `T_j <= 85 degC` | **Pass** (`+16 K` margin) | **Fail** (`-6 K` margin) |
| `margin` | `85 degC - T_j` | `16 K` | `-6 K` |

**Observe specifically**:
- Does the participant find how to start typing on a blank canvas within 30 s?
- Do affine temperature units (`°C` / `degC` vs. `K` temperature difference)
  evaluate without confusing offset errors?
- Does leaving `margin =` unfinished block editing `P_loss` or corrupt the rest
  of the calculation?

---

### Task 2 — Connect CSV measurements and verify provenance (10 min)

> **Participant prompt**: *"Bring in `heater-bench.csv` from your folder. Using
> the 20 W continuous-rating measurement row directly from that table, compute
> the measured thermal resistance in K/W and compare it against your assumed
> 2.2 K/W. Tell me which exact row and units your calculated number comes from,
> and explain what is happening at the 30 W test point."*

**Analytical reference answers**:

- **Source record**: Row 3 (`power = 20 W`, `delta_T = 36.4 K`,
  `case_temp = 61.4 degC`, note `Continuous rating`).
- **Measured thermal resistance**:
  `R_meas = delta_T / power = 36.4 K / 20 W = 1.82 K/W`.
- **Assumed vs. measured comparison**:
  `R_th - R_meas = 2.2 - 1.82 = 0.38 K/W` (`R_meas / R_th = 0.827`, i.e., the
  assumed model is `17.3%` conservative at 20 W).
- **30 W observation (Row 5)**: `delta_T` is blank (`Thermocouple dropout`),
  not `0 K`. The participant must recognize the missing value and confirm it is
  not silently treated as zero.

**Observe specifically**:
- Does the participant bind the measurement value rather than manually retyping
  `36.4`? (Manual retyping is a provenance miss; ask *"How would you keep this
  linked if the CSV updates?"* and log the friction.)
- Can the participant point back to Row 3 and correctly state units (`K`, `W`,
  `K/W`)? A fast numerical answer with wrong source understanding fails Task 2.

---

### Task 3 — Explore, branch a corner, trace, and hand off (10 min)

> **Participant prompt**: *"Keep `P_loss = 30 W`, where your 85 °C check is
> failing. Explore changing thermal resistance until the check passes, and
> accept a passing design of `1.8 K/W`. Next, create a separate 'Hot Ambient'
> operating corner at `45 °C` without losing your `25 °C` baseline, and compare
> both corners. Plot junction temperature versus power across `10–35 W`. From
> the plot, trace back to the formula and inputs behind it. Finally, undo and
> redo one edit, save the workspace file, and open that file in the clean
> browser window."*

**Analytical reference answers**:

| Check item | Expected analytical value |
| --- | --- |
| Exact pass threshold at `30 W`, `25 °C` | `R_th <= (85 - 25) / 30 = 2.00 K/W` |
| Accepted Baseline (`30 W`, `25 °C`, `1.8 K/W`) | `T_j = 79 °C`, **Pass** (`+6 K` margin) |
| Hot Ambient corner (`30 W`, `45 °C`, `1.8 K/W`) | `T_j = 99 °C`, **Fail** (`-14 K` margin) |
| Plot endpoints (`10 W` to `35 W` at `25 °C`, `1.8 K/W`) | `43 °C` at `10 W` to `88 °C` at `35 W` |
| Fresh-profile reopen | Identical values (`79 °C` Baseline, `99 °C` Hot Ambient), intact CSV source link, zero silent data loss |

**Observe specifically**:
- Does live exploration clearly distinguish preview state from accepted state?
- Does creating the Hot Ambient corner preserve the Baseline `25 °C` value?
- Does Undo/Redo behave predictably across scenario and formula edits?
- Does the exported `.manifold` file reopen cleanly in the second profile? Any
  failed reopen or numerical drift is an immediate `P0` blocker.

---

## Agent CLI, MCP, and Live System DSL parity protocol (5 min)

After the human session (or as a facilitator verification pass on the saved
`.manifold` artifact), verify that an engineering agent can discover, inspect,
and reproduce the same operations without UI automation or shell escape hatches
(see [canvas agent interface](../reference/mcp.md) and
[working with agents](agents.md)):

1. **Live System DSL round-trip (`Code ↔ Canvas`)**:
   - Press `Ctrl+K` (or open **View → Live System DSL (Code ↔ Canvas)**) to open
     the inspector on the **DSL** tab.
   - Verify the exported declarative DSL shows `T_amb`, `P_loss`, `R_th`, `T_j`,
     the `T_j <= 85 degC` check, and the `Hot Ambient` corner.
   - Apply a small DSL patch (e.g., change `R_th = 1.7 K/W`), verify `T_j`
     updates to `76 °C` (Baseline) and `96 °C` (Hot Ambient), and verify a
     single **Undo** restores `1.8 K/W`.
2. **Local CLI verification**:
   - Inspect and evaluate the saved `.manifold` file via the local CLI workflow
     documented in [working with agents](agents.md), confirming the evaluated
     outputs match the canvas (`79 °C` Baseline, `99 °C` Hot Ambient) and that
     invalid patches (unit mismatch or syntax error) are rejected cleanly.
3. **MCP inspection & trust boundary check**:
   - Verify `inspect_canvas` reports stable object IDs, evaluated values, active
     corner, and CSV source bindings.
   - Confirm file export, browser permission grants, and final design acceptance
     remain human-owned rather than silently auto-committed.

---

## Observation log template

Copy one sheet per participant. Never store proprietary participant work.

```markdown
### Session Header
- Participant ID: P01
- Engineering discipline & primary tools: (e.g., Thermal/ME — Excel, MATLAB, Python)
- Tool order: Manifold first / Familiar tool first
- App commit SHA & browser:
- Date:

### Task Log
| Task | Start–End | Elapsed | Hint Tier (H0–H3) | Numerical Match | Provenance Correct | Undo / Recovery | Outcome (Pass / Friction / Blocker) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 Authoring | | | | Y / N | N/A | Y / N | |
| T2 CSV & Provenance | | | | Y / N | Y / N | Y / N | |
| T3 Explore, Corner & Handoff | | | | Y / N | Y / N | Y / N | |
| Parity Check (DSL/CLI/MCP) | | | | Y / N | Y / N | Y / N | |

### Timestamped Friction & Quotes
- `[mm:ss]` Expected: … | Observed: … | Hint given (tier): … | Quote: "…"

### Post-Session Debrief
1. What felt most natural or faster than your usual workflow?
2. Where did you hesitate or worry you might lose work?
3. Did you trust the numbers, units, and CSV links? Why or why not?
4. Would you hand the saved `.manifold` file to a teammate without a walkthrough?
```

---

## Pass / blocker scoring rubric and exit gate

Score every observed issue immediately after the session while the recording is
fresh:

| Severity | Definition | Required action |
| --- | --- | --- |
| **`P0` Blocker** | Task cannot complete without `H3` intervention; silent wrong numerical/unit result; lost or corrupted data on Undo or `.manifold` reopen; wrong source/row identity reported as valid. | Stops milestone exit. Convert to a minimal reproduction + automated regression check and retest with a fresh participant. |
| **`P1` Major Friction** | Task completes with `H2` hint, > 2 wrong turns, or > 2 min delay on a core step (blank-canvas entry, CSV binding, Vary acceptance, corner creation, or tracing). | Prioritize immediately after `P0` issues; fix before broadening scope or adding new panels. |
| **`P2` Minor Polish** | Self-recovered hesitation (`H0`/`H1`), copy ambiguity, or layout roughness with accurate mental model and correct numbers. | Log for batch refinement; does not block milestone exit. |
| **Pass** | Completed at `H0` or `H1`, analytical numbers match within rounding tolerance, provenance explanation is accurate, and Undo/reopen preserve state cleanly. | Record as passing directional evidence. |

### Milestone exit criteria

Aligned with the [roadmap decision gate](../ecosystem-and-roadmap.md#decision-gate),
the blank-canvas working loop passes this study gate only when across **3–5
unfamiliar engineers**:

1. **Zero `P0` blockers** remain open (especially zero unit errors, zero
   silent provenance errors, and zero `.manifold` fresh-profile reopen failures).
2. **At least 80% of tasks** complete at `H0` or `H1` without control-naming
   hints.
3. **100% of passing Task 2 completions** include an accurate verbal explanation
   of source row (`Row 3`), units (`K/W`), and missing data (`Row 5` dropout).
4. **100% of saved `.manifold` artifacts** reopen cleanly in a fresh browser
   profile and pass the DSL/CLI/MCP parity spot-check.

### Automated session scoring

Record each completed session as a JSON file (`participantId`, `reopenClean`,
`tasks: [{ id, completed, durationSeconds, hintTier, provenanceAccurate?, baselineDurationSeconds? }]`,
`blockers: [{ severity, taskId?, summary }]`) and score the cohort deterministically:

```sh
node scripts/score_usability_study.mjs path/to/P01.json path/to/P02.json path/to/P03.json
```

The scorer enforces the 3-participant minimum (`insufficient-data`), flags any
`P0` blocker, `H3` intervention, `<80%` `H0`/`H1` completion, or reopen/provenance
failure (`fix-first`, exit 3), and emits `go` (exit 0) only when every milestone
exit criterion holds.
