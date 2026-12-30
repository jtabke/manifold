# Manifold v2 Repository Guidance

## Architecture Invariants

- **Three irreducible primitives (`Card` + `Link` + `Case`)** in `crates/manifold-protocol`: do not introduce siloed block/feature types when the capability composes from `Card` (3-plane `Base | Ink | Live`, tabs, multiplicity), `Link` (`Flow | Provenance`, `Card | Symbol | Region` anchors), and `Case` (`Overlay | Sequence`, `Draft | Proposed | Adopted | Archived`).
- **Rust core owns all domain truth:** units (`manifold-units`), math & correlated `Ensemble` uncertainty (`manifold-math`), graph & `.manifold` ZIP archive (`manifold-graph`), DAG/SCC evaluator & `explore` (`manifold-eval`), spatial R-tree (`manifold-spatial`), and WASM/native bridges (`manifold-wasm`, `manifold-cli`).
- **Thin TypeScript UI (`web/`, hard `<= 8,000 LOC` budget):** immediate-mode Canvas2D renderer + transient inline input. Zero math, solver, or graph-invariant logic in TypeScript. All protocol types are generated via `ts-rs` into `web/src/engine/generated/`.

## Agent-Facing Feature Parity

- A new canvas feature is not complete until an agent can discover and use its meaningful operations via `manifold` CLI and `manifold mcp` (`< 6 KB` 5-tool schema). Reuse the validated `CommandBatch` domain commands, stable IDs, optimistic revision checks, and Undo rules.
- **Capability is not permission.** Human-owned trust controls apply everywhere:
  - `manifoldd` enforces per-session Bearer auth and localhost-only CORS; agents stage `Proposal`s via `prepare_edit` for human `Apply / Dismiss` in the browser.
  - Compute plugins (`manifold-cli` / MCP `run_plugin`) execute ONLY from a human-configured `--plugins <registry.json>` allowlist — never add a generic shell, code, or UI automation escape hatch.

## Verification Before Pushing

- Run `make check` before committing any code or workflow change (`cargo test`, `cargo clippy -D warnings`, `wasm32` check, WASM smoke, `tsc` + Vite build).
- After any `web/` UI, CSS, layout, or interaction edit, run `make check-ui-smoke` (Chromium + WASM E2E).
- After any `daemon.rs`, `mcp.rs`, or sync edit, run `make check-browser-fast` (includes live `manifold mcp` → `manifoldd` → Chromium Proposal Diff + bidirectional sync E2E).
