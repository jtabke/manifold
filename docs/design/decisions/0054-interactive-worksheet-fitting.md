# 0054 Interactive worksheet fitting

Status: Proposed

Date: 2026-12-14

## Context

[Indexed predictions](0053-indexed-joins-and-predictions.md) let a user
compare a worksheet model with experimental readings. Users also need
to estimate unknown parameters, see where the equation misses the data
and decide whether to change the worksheet. Sampling points from a
chart can bias the estimate. Automatically changing assumptions during
selection can also change the very observations being fitted.

## Decision

Fit only on explicit request. Resolve the active worksheet and selection
with the same analysis plan as a bound quantity. Use the measured column
from the projection or lookup. Freeze membership after filtering, before
aggregation or visual sampling. Keep the input, observation and source
row for each usable pair in the scheduled worker. Use fixed coefficients
from the active scenario and allow the user to select literal assumptions
in the model dependency chain.

Use damped nonlinear least squares with a finite-difference Jacobian.
Accumulate QR factors one row at a time. Reject invalid trial steps and
report rank deficiency or nonconvergence. Use the final factor and
residual variance for approximate local Student intervals for parameters
and the mean response. Display a bounded sample including extreme
residuals with source-row references. Evaluate the fitted equation and
its mean interval at additional inputs within the measured range to show
curvature and domain gaps. Neither display sample drives the solve.

Keep previews outside the document. Validate snapshot identity, worksheet
dependencies, active scenario, analysis and selection again on apply.
Only the host issues fit previews. Agents inspect the result and refer
to it by opaque ID in a guarded edit. Write the reviewed values through
the same session commands as other input changes in one transaction.
Undo restores the previous inputs. Reopening never reruns a fit.

## Consequences

Memory grows with the usable row count and the square of the parameter
count. The primary CSV stays in local storage. Runtime grows with the
number of model evaluations. Cancellation terminates the scheduled worker.
Starting values affect convergence. The uncertainty calculation assumes
independent, equal-variance errors. The mean band is not a prediction
interval for future observations.

## Validation and review

Exercise the [fit walkthrough](../../guides/live-table.md#fit-a-worksheet-model)
on desktop and narrow screens. Compare linear fits and intervals with
closed forms and nonlinear fits with an independent reference. Check
unit conversion, missing values, insufficient data, nonidentifiability,
source refresh, linked selection, cancellation, forged and stale IDs,
scenario isolation, review, Undo and reload.
