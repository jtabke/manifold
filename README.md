# Manifold v2

**A bicycle for the engineering mind.**

Manifold v2 is a local-first, Rust-powered spatial engineering engine that compiles to both **WebAssembly** (for a 60–120 fps immediate-mode Canvas2D web workspace) and a **single native binary** (`manifold`) providing CLI, live HTTP+WebSocket daemon (`manifoldd`), universal MCP server (`< 6 KB` schema), and out-of-process compute plugins (Python/SciPy/FEA/CAD).

---

## Three Irreducible Primitives

Instead of bolting together disconnected calculators, CAD tools, and trade-study spreadsheets, every Manifold v2 workspace composes from **three primitives**:

1. **`Card`** — A spatial engineering sheet with 3 non-destructive planes (`Base | Ink | Live`), zero-ceremony equation tabs (`P = 10 ± 0.5 kW`, `P >= 8 kW`), multiplicity (`count` / `activeCount` for `N-1` redundancy), tags, and optional media/data/plugin layers.
2. **`Link`** — A directed thread (`Card | Symbol | Region` anchors) carrying either typed `Flow` (`Scalar | Ensemble | AxisSeries | TableRef` with many-to-one `Sum | Max | Min` bus aggregation) or pinned `Provenance`.
3. **`Case`** — A flat, inspectable overlay (`Draft | Proposed | Adopted | Archived`) unifying Operating Corners, Design Options, Agent Proposals, and ordered Mission Phase `Sequence`s (`E_net` integration + sparklines).

Uncertainties written with `±` (e.g. `R_th = 1.2 ± 0.15 K/W`, `R_ds = 25 mOhm ± 10%`) evaluate as correlated `Ensemble` draws across the DAG and coupled Tarjan SCCs — eliminating interval dependency explosion (`x - x == 0` identically) while computing gate `fail_prob` in sub-millisecond WASM time.

---

## Workspace Layout

| Path | Role |
| --- | --- |
| `crates/manifold-units` | 8-component SI dimensional algebra, affine `°C`/`°F` vs `K`, compound unit parser/formatter |
| `crates/manifold-math` | Expression AST, scientific built-ins, inequality gates, correlated `±` ensemble evaluation |
| `crates/manifold-protocol` | Canonical `Card + Link + Case` + `CommandBatch` schema (`ts-rs` → `web/src/engine/generated/`) |
| `crates/manifold-graph` | Atomic `CommandBatch` engine, `Arc`-shared Undo/Redo, `impact_graph`, hardened `.manifold` ZIP I/O |
| `crates/manifold-eval` | Topological DAG + Tarjan SCC coupled-physics solver, `Sequence` integrator, `prepare_edit`, `explore` (`sweep`, `sensitivity`, `solve_for`) |
| `crates/manifold-spatial` | R-tree hit testing, marquee queries, and link routing |
| `crates/manifold-wasm` | `wasm-bindgen` bridge (~0.2 ms scalar / ~1.0 ms 16-draw ensemble Lunar Base eval) |
| `crates/manifold-cli` | Unified `manifold` binary: `init`, `inspect`, `prepare`, `apply`, `serve` (`manifoldd`), `mcp`, `plugin` |
| `web/` | Thin immediate-mode Canvas2D spatial UI (~3.0k LOC, ~17.5 kB gzipped JS) |
| `plugins/python-sdk/` | Zero-dependency `@block(...)` Python JSON-RPC 2.0 plugin SDK + Lunar Radiator & Cantilever Beam examples |

---

## Quick Start

Prerequisites: **Rust (stable)** + `wasm32-unknown-unknown` + `wasm-pack`, **Node 24+**, and **Python 3** (for compute plugins).

```sh
# Install web dependencies & build WASM + CLI + Web UI
npm --prefix web ci
make build

# Run the browser spatial canvas locally (WASM-backed, offline-first)
make dev
```

### Live Human + Agent Co-Engineering (`manifoldd` + MCP)

```sh
# 1. Initialize a portable `.manifold` archive
./target/debug/manifold init lunar.manifold --id lunar-base

# 2. Start the authenticated local daemon (prints tokenized browser URL)
./target/debug/manifold serve lunar.manifold --port 7742
# Open: http://127.0.0.1:5173/?daemon=http://127.0.0.1:7742&token=<printed-token>

# 3. Connect any MCP-capable agent (Claude, Gemini, Codex, etc.)
./target/debug/manifold mcp lunar.manifold \
  --daemon http://127.0.0.1:7742 \
  --token <printed-token> \
  --plugins plugins.json
```

When connected to `manifoldd`, agent `prepare_edit` calls stream live to the browser's **Proposal Diff Bar** (showing `+N/~M/-K` structural diffs, semantic `before → after` value shifts, and gate transitions) for human **Apply / Dismiss**, while manual edits in the browser sync bidirectionally back to disk with atomic writes.

---

## Out-of-Process Compute Plugins (Python SDK)

Wrap any Python / NumPy / SciPy / FEA / CAD function using [`plugins/python-sdk/manifold_plugin.py`](plugins/python-sdk/manifold_plugin.py):

```python
from manifold_plugin import block

@block(
    id="thermal.lunar_radiator",
    name="Stefan-Boltzmann Radiator",
    inputs=[("Q_reject", "W"), ("T_rad", "K"), ("T_sink", "K"), ("emissivity", "1")],
    outputs=[("A_rad", "m^2"), ("q_flux", "W/m^2")],
)
def solve(inputs, corner):
    ...
```

Test directly with the CLI (every returned output is SI unit-checked and content-hash cached):

```sh
./target/debug/manifold plugin --describe python3 plugins/python-sdk/examples/lunar_radiator.py
```

---

## Verification

```sh
make check              # Rust tests, clippy -D warnings, wasm32 check, WASM smoke, TS + Vite build
make check-ui-smoke     # Chromium + WASM canvas E2E (web/tests/e2e.mjs)
make check-browser-fast # Full Chromium E2E including live MCP -> manifoldd -> browser sync (web/tests/e2e-daemon.mjs)
```

[License (Apache-2.0)](LICENSE)
