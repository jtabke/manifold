# Manifold canvas

The browser application and headless automation adapters for Manifold. This package owns
canvas domain schemas, worksheet derivation, rendering and interaction, local/native file
handling, and the restricted Python sampling host. Accepted changes and computation evidence
use the shared [`@manifold/foundation`](../../packages/foundation/README.md) owner.

## Run locally

From the repository root, with Python 3.11+, Node 22.18+ and npm:

```sh
make setup
make canvas
```

Open [the canvas](http://127.0.0.1:58310/).

## Worksheet views

Use **View** to switch between Worksheet, Explore (the Focus workspace)
and Present. Presentation renders the accepted worksheet, not a new model.
**Show all work** expands hidden steps and adds substitutions. **Print / PDF**
uses browser printing. Density changes are local browser preferences. Neither
view changes nor formatting feed rounded quantities back into computations.

Click a calculated number for its inspector. **Trace** follows the calculation
on the canvas; **Relationship lens** opens a temporary dependency map.
Collapse an arranged calculation to see important inputs, results and checks;
**Show work** reopens it. The [canvas guide](../../docs/guides/canvas.md)
covers editing sections, live narrative and summary rows.

## Worksheet readings

Results default to four significant digits. Automatic units use engineering prefixes
for simple SI units: `0.04 m` appears as `40 mm`, and `999.99 W` rounds to `1 kW`.
An explicit display unit keeps its scale. Compound units keep their powers (for
example, `kg·m·s⁻²`). Hover over the number for its full decimal value in the
selected unit, or in the unprefixed worksheet unit when automatic. A literal such
as `1.2000` keeps its authored digits. Rounding never changes a calculation or check.

`displayWorksheetValue(q, label?, format?)` and `FormattedQuantity` use the same
formatter. `significant`, `scientific` and `engineering` take 1–15 significant
digits; `fixed` takes 0–15 decimal places and pads zeros. Engineering exponents
are multiples of three. Use `fullWorksheetValue` for inspection and the numeric
`Quantity.value` for computation, never a parsed display string.

## Documentation

- [Canvas guide](../../docs/guides/canvas.md): controls, drawing, models and file handling.
- [Agent workflow](../../docs/guides/agents.md): bounded automation and candidate review.
- [CLI reference](../../docs/reference/cli.md): commands, JSON payloads and exit codes.
- [Headless API reference](../../docs/reference/headless-api.md): TypeScript integration.
- [Development guide](../../docs/development/README.md): setup, checks and diagnostics.
- [Extension patterns](../../docs/design/canvas-extension-patterns.md): implemented operation,
  renderer, computation and storage contracts.
- [Repository map](../../docs/repository.md): module ownership and tooling boundaries.
