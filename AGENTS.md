# Manifold repository guidance

## Agent-facing feature parity

- A new canvas feature is not complete until an agent can discover and use its meaningful operations. For each new user-visible capability, specify how agents inspect its state and perform its supported edits. Visual gestures need not be simulated: expose their underlying intent or data.
- Update the relevant agent capabilities, schemas, and documentation in the same change. Reuse the application's validated domain commands, stable object IDs, transaction, conflict and Undo rules. Test the operation through the agent interface as well as the UI, including discovery, resulting state, and rejection of invalid requests.
- Capability is not permission. Keep approval, permission grants, credentials, and other trust controls human-owned. Do not add a generic shell, code, or UI automation escape hatch to achieve parity. If a surface intentionally cannot expose an operation, document the reason and the supported alternative instead of silently omitting it.

## Verification before pushing

- Run `make check` before committing any code or workflow change.
- After any canvas UI, CSS, layout, z-index, theme, or interaction edit, run `make check-ui-smoke` (~20s parallel smoke suite covering core UI canaries) before committing or pushing.
- For broad canvas changes (routing, selection, toolbars, CSS stacking, or shared hooks), run `make check-browser-fast` (full 4-shard parallel browser suite locally on ephemeral ports) before pushing.
- Keep canvas stacking layers ordered via the centralized `--z-*` tokens in `apps/canvas/src/regions/styles/canvasTheme.css` instead of adding ad-hoc `z-index` literals.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflows and implementation boundaries.
