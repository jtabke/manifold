# Manifold Repository Guidance

## Architecture Invariants

- **Three irreducible primitives (`Card` + `Link` + `Case`)** in `crates/manifold-protocol`: do not introduce siloed block/feature types when the capability composes from `Card` (3-plane `Base | Ink | Live`, tabs, multiplicity), `Link` (`Flow | Provenance`, `Card | Symbol | Region` anchors), and `Case` (`Overlay | Sequence`, `Draft | Proposed | Adopted | Archived`).
- **Zero domain hardcoding:** Never hardcode example-specific symbols, tags, or units (`"mass"`, `"power"`, `"thermal"`, `"habitat"`, `W/kg`-only parsers) in `crates/` or `web/src/` outside demo fixtures and tests. Derive objectives, rollups, tags, and unit scaling dynamically from primitives and `SymbolMeta`.
- **Rust core owns all domain truth:** units (`manifold-units`), math & correlated `Ensemble` uncertainty (`manifold-math`), graph & `.manifold` ZIP archive (`manifold-graph`), DAG/SCC evaluator & `explore` (`manifold-eval`), spatial R-tree (`manifold-spatial`), and WASM/native bridges (`manifold-wasm`, `manifold-cli`).
- **Thin Modular TypeScript UI (`web/`, `<= 15,000 LOC` budget):** immediate-mode Canvas2D renderer + focused studio modules (`compareStudio.ts`, `workspace.ts`, `inspector.ts`, etc.). Zero math, solver, or graph-invariant logic in TypeScript. All protocol types are generated via `ts-rs` into `web/src/engine/generated/` (`cargo test -p manifold-protocol`).
- **UI craft standards:** Use crisp monochrome inline SVGs (`stroke="currentColor"`) instead of cryptic/emoji Unicode glyphs, uniform bar control heights (`26px`), and zero left-edge "fingernail" accent stripes.

## Agent-Facing Feature Parity

- A new canvas feature is not complete until an agent can discover and use its meaningful operations via `manifold` CLI and `manifold mcp` (`< 6 KB` 5-tool schema). Reuse the validated `CommandBatch` domain commands, stable IDs, optimistic revision checks, and Undo rules.
- **Zero MCP schema drift:** Whenever a `Command` variant, `explore` action, or plugin capability changes, update `capabilities_for_topic` in `crates/manifold-cli/src/mcp.rs` in the same commit.
- **Capability is not permission.** Human-owned trust controls apply everywhere:
  - `manifoldd` enforces per-session Bearer auth and localhost-only CORS; agents stage `Proposal`s via `prepare_edit` for human `Apply / Dismiss` in the browser.
  - Compute plugins (`manifold-cli` / MCP `run_plugin`) execute ONLY from a human-configured `--plugins <registry.json>` allowlist — never add a generic shell, code, or UI automation escape hatch.

## Verification Before Pushing

- **Run `make ci` before pushing** — wipes `target/wasm-pkg-node`, `web/src/engine/wasm`, and `web/dist`, then runs the exact `.github/workflows/ci.yml` sequence (`check-rust`, `check-wasm`, `check-web`, `check-browser-fast`) so stale local artifacts never mask clean-runner CI failures.
- For fast local iteration before the final `make ci`: use `make check` (`cargo test`, `clippy -D warnings`, `wasm32`, WASM smoke, `tsc` + Vite build) and `make check-ui-smoke` (`web/tests/e2e.mjs`).
- After any `crates/manifold-protocol` edit, regenerate TypeScript bindings (`cargo test -p manifold-protocol`).
- After non-trivial `web/` visual or layout edits, capture and inspect a HiDPI Chromium screenshot and verify `web/src/` stays within the `<= 15,000 LOC` budget.
