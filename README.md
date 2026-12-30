<p align="center">
  <img src="docs/images/manifold-aurora.svg" alt="Manifold" width="420">
</p>

<h1 align="center">Manifold</h1>
<p align="center"><strong>A bicycle for the engineering mind.</strong></p>

Manifold is a local-first, Rust-powered spatial engineering engine that compiles to both **WebAssembly** (for a 60–120 fps immediate-mode Canvas2D web workspace) and a **single native binary** (`manifold`) providing CLI, live HTTP+WebSocket daemon (`manifoldd`), universal MCP server (`< 6 KB` schema), and out-of-process compute plugins (Python/SciPy/FEA/CAD).

![Manifold Studio Slate Spatial Engineering Canvas](docs/images/hero-canvas.png)

---

## Three Irreducible Primitives

Instead of bolting together disconnected calculators, CAD tools, and trade-study spreadsheets, every Manifold workspace composes from **three primitives**:

1. **`Card`** — A spatial engineering sheet with 3 non-destructive planes (`Base | Ink | Live`), zero-ceremony equation or compute-plugin tabs (`P = 10 ± 0.5 kW`, `P >= 8 kW`), multiplicity (`count` / `activeCount` for `N-1` redundancy), tags, and optional media/data layers.
2. **`Link`** — A directed thread (`Card | Symbol | Region` anchors) carrying either typed `Flow` (`Scalar | Ensemble | AxisSeries | TableRef` with many-to-one `Sum | Max | Min` bus aggregation) or pinned `Provenance`.
3. **`Case`** — A flat, inspectable overlay (`Draft | Proposed | Adopted | Archived`) unifying Operating Corners, Design Options, Agent Proposals, and ordered Mission Phase `Sequence`s (`E_net` integration + sparklines).

Uncertainties written with `±` (e.g. `R_th = 1.2 ± 0.15 K/W`, `R_ds = 25 mOhm ± 10%`) evaluate as correlated `Ensemble` draws across the DAG and coupled Tarjan SCCs — eliminating interval dependency explosion (`x - x == 0` identically) while computing gate `fail_prob` in sub-millisecond WASM time.

---

## Capabilities

- **3-Level Semantic Zoom & Auto-Organize:** Seamless zoom from live equation sheets (`LOD 0`) → telemetry plates (`LOD 1`) → subsystem architecture blocks with unit-agnostic rolled-up budgets, bundled flow highways, direct rigid-body drag, load shedding (`M`), and `Alt+Hold` N-1 fault probes (`LOD 2`). Rust Sugiyama hierarchical layout (`Shift+L` / **Organize**) arranges cards and subsystems left-to-right by signal flow.

![3-Level Semantic Zoom and Rust Sugiyama Auto-Organize](docs/images/semantic-zoom-organize.gif)

- **Domain-Agnostic Pareto Trade Explorer:** Discovers rolled-up objectives dynamically from `SymbolMeta`, ranks shadow-price leverage drivers, searches discrete load-shedding / redundancy / alternate tabs plus continuous tunable scalar knobs, and morphs the live canvas on hover before adopting any point as a `Case`.

![Live Case Overlays and Pareto Trade Explorer](docs/images/live-cases-and-pareto.gif)

- **Universal Malleability Primitives:** Any `Card` automatically plots `Value::AxisSeries` curves (`min()`, `max()`, `mean()`, `at()` flow across `Link`s into gates), renders allowlisted plugin SVG/PNG visual artifacts safely onto its `Base` plane via Canvas2D, and queries inline `Card.data` CSV tables via `lookup()` and `interp()` (authored transactionally via `Command::SetCardData`) — letting engineers and agents compose robotics drives, OTS BOM catalogs, transient ODEs, and 2D blueprints from the same 3 primitives.

![Composable CSV Catalog, Correlated Uncertainty Drive Equations, and Live Transient ODE AxisSeries Curve](docs/images/malleable-primitives-live.gif)

- **7 High-Contrast Themes & Typographic Math:** `Studio Slate` default plus 6 curated light/dark themes (WCAG AA), native Canvas2D math subscripts/superscripts (`Q_reject` → `Qᵣₑⱼₑ𝒸ₜ`, `m²`), and crisp monochrome inline SVG instrument chrome.
- **Live Human + Agent Co-Engineering:** Connect any MCP agent to `manifoldd` for real-time **Proposal Diff** review (`Preview`, `Focus`, `Apply`, `Dismiss`) with per-session Bearer auth, localhost-only CORS, and atomic disk persistence.

![Live Agent Proposal Diff Review with Canvas Preview and One-Click Apply](docs/images/agent-coengineering-live.gif)
- **Out-of-Process Compute Plugin Cards:** Attach allowlisted local Python/native solvers to any `Card` tab (`TabFidelity::Plugin`), resolving live upstream inputs with SI unit verification and content-hash caching.

---

## Workspace Layout

| Path | Role |
| --- | --- |
| `crates/manifold-units` | 8-component SI dimensional algebra, affine `°C`/`°F` vs `K`, compound unit parser/formatter |
| `crates/manifold-math` | Expression AST, scientific built-ins, inequality gates, correlated `±` ensemble evaluation |
| `crates/manifold-protocol` | Canonical `Card + Link + Case` + `CommandBatch` schema (`ts-rs` → `web/src/engine/generated/`) |
| `crates/manifold-graph` | Atomic `CommandBatch` engine, `Arc`-shared Undo/Redo, Sugiyama auto-layout, `impact_graph`, `.manifold` ZIP I/O |
| `crates/manifold-eval` | Topological DAG + Tarjan SCC solver, `Sequence` integrator, `prepare_edit`, `explore` (`sweep`, `sensitivity`, `solve_for`, `pareto`) |
| `crates/manifold-spatial` | R-tree hit testing, marquee queries, and link routing |
| `crates/manifold-wasm` | `wasm-bindgen` bridge (~0.2 ms scalar / ~1.0 ms 16-draw ensemble eval) |
| `crates/manifold-cli` | Unified `manifold` binary: `init`, `inspect`, `prepare`, `apply`, `serve` (`manifoldd`), `mcp`, `plugin` |
| `web/` | Thin immediate-mode Canvas2D spatial UI (`<= 8,000 LOC` budget, zero math/solver logic in TS) |
| `plugins/` | Zero-dependency `@block(...)` Python JSON-RPC 2.0 SDK, `registry.json`, and Cantilever Beam / Lunar Radiator examples |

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
./target/debug/manifold init workspace.manifold --id my-system

# 2. Start the authenticated local daemon (with optional allowlisted compute plugins)
./target/debug/manifold serve workspace.manifold --port 7742 --plugins plugins/registry.json
# Open: http://127.0.0.1:5173/?daemon=http://127.0.0.1:7742&token=<printed-token>

# 3. Connect any MCP-capable agent (Claude, Gemini, Codex, etc.)
./target/debug/manifold mcp workspace.manifold \
  --daemon http://127.0.0.1:7742 \
  --token <printed-token> \
  --plugins plugins/registry.json
```

When connected to `manifoldd`, agent `prepare_edit` calls stream live to the browser's **Proposal Review Rail** (`Preview`, `Focus`, `Apply`, `Dismiss`) showing structural diffs, semantic `before → after` shifts, and gate transitions, while manual edits in the browser sync bidirectionally back to disk with atomic writes.

---

## Out-of-Process Compute Plugins (Python SDK)

Wrap any Python / NumPy / SciPy / FEA / CAD function using [`plugins/python-sdk/manifold_plugin.py`](plugins/python-sdk/manifold_plugin.py):

```python
from manifold_plugin import block

@block(
    id="structural.cantilever_beam",
    name="Cantilever Beam Deflection & Stress",
    inputs=[("F", "N"), ("L", "m"), ("E", "Pa"), ("b", "m"), ("h", "m")],
    outputs=[("delta_max", "m"), ("sigma_max", "Pa")],
)
def solve_beam(inputs, corner):
    ...
```

Test directly with the CLI (every returned output is SI unit-checked and content-hash cached):

```sh
./target/debug/manifold plugin --describe python3 plugins/python-sdk/examples/cantilever_beam.py
```

---

## Verification

```sh
make ci                 # Clean-room local mirror of .github/workflows/ci.yml (recommended before pushing)
make check              # Rust tests, clippy -D warnings, wasm32 check, WASM smoke, TS + Vite build
make check-ui-smoke     # Chromium + WASM canvas E2E (web/tests/e2e.mjs)
make check-browser-fast # Full Chromium E2E including live MCP -> manifoldd -> browser sync (web/tests/e2e-daemon.mjs)
```

[License (Apache-2.0)](LICENSE)
