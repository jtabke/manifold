# Contributing

Manifold is built around three irreducible primitives (`Card` + `Link` + `Case`), a Rust core engine compiling to both WASM and native CLI/daemon/MCP, and a thin Canvas2D TypeScript UI. Review [AGENTS.md](AGENTS.md) for the repository's architecture invariants and agent-parity rules before making structural changes.

## Setup

Prerequisites: **Rust (stable)** with `clippy`, `rustfmt`, and `wasm32-unknown-unknown`, **wasm-pack**, **Node 24+**, and **Python 3**.

```sh
npm --prefix web ci
make build
make dev
```

To run the live authenticated daemon (`manifoldd`) with local Python compute plugins:

```sh
./target/debug/manifold serve workspace.manifold --port 7742 --plugins plugins/registry.json
```

## Verification

Run the clean-room CI mirror before pushing:

```sh
make ci
```

For fast local iteration:

```sh
make check              # cargo test, clippy -D warnings, wasm32, WASM web+node smoke, tsc + vite build
make check-ui-smoke     # Chromium + WASM canvas E2E (web/tests/e2e.mjs)
make check-browser-fast # Full Chromium E2E including live MCP -> manifoldd -> browser sync (web/tests/e2e-daemon.mjs)
```

Browser checks use Playwright-managed Chromium (`npx --prefix web playwright install chromium`) or `/usr/bin/chromium` when present; set `MANIFOLD_BROWSER_EXECUTABLE=/path/to/chromium` to override.

## Implementation Boundaries

- **Rust core owns all domain truth:** units (`manifold-units`), math & correlated `Ensemble` uncertainty (`manifold-math`), graph & `.manifold` ZIP archive (`manifold-graph`), DAG/SCC evaluator & `explore` (`manifold-eval`), spatial R-tree (`manifold-spatial`), and WASM/native bridges (`manifold-wasm`, `manifold-cli`).
- **Thin TypeScript UI (`web/`, `<= 8,000 LOC` budget):** immediate-mode Canvas2D renderer + transient inline input. Keep math, solver, and graph-invariant logic out of TypeScript. After editing `crates/manifold-protocol`, regenerate bindings with `cargo test -p manifold-protocol`.
- **Zero domain hardcoding:** Never bake example-specific symbols, tags, or units (`"mass"`, `"power"`, `"thermal"`, `"habitat"`) into `crates/` or `web/src/` outside demo fixtures and tests.
- **Agent-facing parity & zero MCP schema drift:** Keep `manifold` CLI and `manifold mcp` (`< 6 KB` 5-tool schema) in sync with canvas capabilities, and update `capabilities_for_topic` in `crates/manifold-cli/src/mcp.rs` whenever commands or `explore` actions change.
- **Trust boundaries:** Preserve per-session Bearer auth, localhost-only CORS, staged `Proposal` review in daemon mode, and `--plugins <registry.json>` allowlisting for compute plugins.

Contributions are licensed under [Apache-2.0](LICENSE).
