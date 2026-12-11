# Contributing

Start with the [vision](docs/vision.md), [interaction design](docs/interaction-design.md)
and [product plan](docs/product-plan.md). Prioritize useful engineering work:
blank-canvas authoring, equation/data connections, computational artifacts and hierarchy
when the problem requires it.

For architecture or ownership changes, follow the [software design](docs/design/README.md)
and [canvas extension patterns](docs/design/canvas-extension-patterns.md). Record consequential
choices in an ADR. The [repository map](docs/repository.md) identifies module boundaries.

## Setup

Requires Python 3.11+, Node 22.18+ and npm.

```sh
npm ci
npm run dev
```

Open the printed development URL at <http://127.0.0.1:58311/>. Frontend edits update live;
Python edits restart the backend. Ctrl-C stops both. `make dev` is an equivalent entry point.
Use `npm run doctor` for setup diagnostics. See the [development guide](docs/development/README.md)
for troubleshooting, built-app preview and focused checks, or the [canvas guide](docs/guides/canvas.md)
for product usage.

The root `package-lock.json` owns all four npm workspaces. Use `npm install` at the root
when updating dependencies and include the lockfile. `npm ci` installs shared tools
and all workspaces.

## Checks

```sh
make check
make check-browser
make check-foundation-package-browser
make verify
```

Browser checks use Playwright-managed Chromium by default:

```sh
npm run setup:browser
```

To use an existing Chromium executable instead, set
`MANIFOLD_BROWSER_EXECUTABLE=/absolute/path/to/chromium`. This selection applies to
both application and foundation browser checks, including `make verify`; no launcher
preload or Chrome installation is required.

`make verify` runs product checks and both browser suites sequentially for local runs.
CI splits the same coverage across parallel `checks`, `browser-platform` and sharded
`browser-canvas` jobs (aggregated by `verify`), while the pinned `numerical` job runs Python
tests and optimizer integration/browser workflows.
Set `PYTHON` to choose another Python executable. Documentation checks include nonignored
working-tree drafts; they do not stage changes.

## Implementation boundaries

- Keep agent-facing capability in step with canvas features. See the
  [agent-facing parity guidance](AGENTS.md#agent-facing-feature-parity).
- Foundation runtime code has no application, experiment, React or Node dependencies.
  Canvas consumers use declared `@manifold/foundation` exports.
- Renderers read immutable state and submit intents through application ports. They do
  not install executors, own durable storage or create a second accepted state/history.
- Preserve strict validation, limits, atomic operations, Undo/Redo, recovery and portable
  file behavior. Opening a file is not permission to execute its contents.
- Preserve source identity and mathematical meaning when changing layout or navigation.
  Incomplete expressions are valid work; missing information must not invent results.
- Test numerical changes against independently calculated results. Distinguish automated
  interaction mechanics from demonstrated usability or physical validity.
- For execution, use the session computation port and shared task scheduler. Install
  trusted, bounded executors only at the composition root; keep stale-result and
  cancellation safeguards intact.

## What belongs in the public repository

Include application/package source, executable tests and fixtures, build/CI tooling,
maintained architecture/user documentation, and curated README assets in `docs/images`.

Keep generated evaluation reports, historical acceptance notes, research experiments,
raw test screenshots, local workspace data, credentials, caches and dependencies local.
The ignore rules define these boundaries; `make check-repo` also rejects force-added
ignored files. Existing local research is not deleted.

Optional workload/profile tools may generate ignored local reports. Reports are not
required inputs to ordinary builds or correctness checks, and CI does not publish them
as artifacts. Engineering provenance inside a user's workspace is product data, not a
repository evaluation report; its contracts and tests must remain intact.

## Documentation changes

Use the [documentation index](docs/README.md) to find each topic's owner. Guides explain user
and agent tasks; reference defines API/CLI contracts; development documentation owns workflows;
design views and ADRs own architecture and rationale. Update the owning page instead of
copying contracts or migration histories into package READMEs. Keep links and CLI help paths
current and run `make check-docs-worktree` after changes.

Contributions are licensed under Apache-2.0.
