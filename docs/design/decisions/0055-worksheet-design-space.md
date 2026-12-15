# 0055 Worksheet design space

Status: Proposed

Date: 2026-12-14

## Context

An output check can pass while a separate requirement fails. A design
review needs to explain this at a single point and compare candidates
under changes to other assumptions.

## Decision

### Named engineering problems

A worksheet owns named problems independently of its plots. A stable problem
ID binds search settings, score filters and investigations. Changing views or
copying a plot study into a problem leaves the original definition intact.
The active scenario supplies the current values. Evaluate these exactly across
cases on demand. Store settings and references, recomputing derived results
from the worksheet so they follow equation changes.

Separate structural validation from grid execution. A large domain remains
usable for current design checks, joint solves and stress tests. Report the
reason when a grid cannot run. Never infer infeasibility from a skipped grid.

### Progressive sampling

A named problem can drive a deterministic sequence of continuous proposals.
The sampler mixes broad coverage, local changes around goal leaders or near
misses, and bisection of segments with opposing feasibility verdicts. It uses
the same unit conversion, case solver, checks and Pareto ranking as the grid.
Filters apply after evaluation. This allows the user to change priorities
while retaining comparison points. The preview budget counts designs across
all cases and limits coordinates, checks and objective readings separately.

Extend a sequence only for the same worksheet projection and search inputs.
Adaptive indices are transient because even a small equation change can move
later proposals. A guarded Keep request supplies the complete physical
coordinate map. Recheck the current bounds, reproducible input assignments
and every case on the staged worksheet before creating a scenario. Keep grid
indices, group and reference separate. Report observed single-axis gaps and
sample counts without claiming a coverage guarantee or optimality.

### Robust adaptive evaluation

Keep optional stress settings on the engineering problem. Use the candidate
shelf's additive deviations and common draws, applied after case assignments.
Include the unperturbed evaluation in each case. Collapse variations into
per-goal worst scores and per-requirement verdicts with witnesses before
ranking designs. A collapsed row may combine different limiting variations.
Keep the plan and seed available for replay without retaining every solve.
Changing the plan starts a fresh sequence. Extending the budget reuses the
previous evaluations, including midpoints shared by multiple refinements.

Use changes in the limiting condition along single-variable segments to
locate narrow tradeoffs. Recompute the actual model at each proposed point.
Only report a one-variable change in eligibility when both assignments were
evaluated and all other design inputs are equal. Keep goal filters separate
from feasibility during sampling and revalidation. A robust Keep operation
requires the saved plan and repeats the stress evaluation before saving.

### Screening changes to a problem

When no adaptive sample matches all checks and score limits, use one extra
adaptive evaluation budget to screen changes to individual variable bounds
and uncertainty intervals. Prioritize nearby misses across distinct patterns
of failing checks, goals and cases. Retest actual coordinates against the
same case overrides, requirements and score limits. Retain the common random
draws, units, endpoint policy and seed for robust tests.

Test outer changes and interior values, then bisect successful changes as
the budget permits. Record only evaluated results. Keep incomplete scans
and unresolved readings visible. A successful change is sufficient for its
witness under the tested conditions. An unsuccessful probe cannot rule out
an untested point or establish the minimum necessary change.

Expose the same read-only scan on the live canvas, SDK and file CLI. A
temporary copy can rerun the full sampler. Saving the witness reuses guarded
problem creation and exact candidate Keep in one transaction. The witness
belongs to the modified problem and must never silently change the source.

### Plot studies and shared evaluation

Keep supporting settings on existing live plot investigations. Use stable
worksheet IDs, physical coordinates and dimension guards. Reuse the
worksheet projection for the objective and all selected inequalities.
Enumerate bounded grids in first-axis-fastest order. Check each
candidate under nominal and named fixed-input overrides. Rank resolved
feasible points by worst-case objective. Keep only the selected design
assignments through normal scenario authoring and one transaction.
Use the same operations for the file CLI and live agent.

Keep the primary goal for compatibility and add ordered secondary goals.
Compare each goal in its own units using Pareto dominance over eligible
points. Preserve the full point identity across single-case projections.
Refinement persists explicit axis samples and a remapped selection, so a
change to a formula cannot silently move a previously reviewed point.
Seeded Latin hypercube draws vary fixed inputs at one selected design.
Keep their empirical summaries separate from deterministic case checks.

## Consequences

Explicit cases preserve the user's assumptions. The synchronous preview
has a bounded evaluation and check budget. Its cache belongs to the live
projection. Native storage retains settings and the selected grid index.
These results carry no solver receipt. Continuous or probabilistic
optimization would require a separate execution and evidence contract.

## Validation and review

Compare against independently calculated grids, verify rejection of
invalid inputs, and cover live edits, saved studies, Undo and offline
inspection. Revisit the preview strategy if interactive latency rises.
