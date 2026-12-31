<p align="center">
  <img src="docs/images/manifold-aurora.svg" alt="Manifold" width="420">
</p>

<h1 align="center">Manifold</h1>
<p align="center"><strong>A bicycle for the engineering mind.</strong></p>

Hardware trade studies usually fracture across three places that drift out of sync by Friday: brittle Excel sheets with hidden unit bugs, disconnected Python scripts, and static block diagrams pasted into slide decks.

**Manifold** replaces all three with one live, unit-checked, uncertainty-propagating spatial workspace. Wire physical equations, part catalogs, and out-of-process Python/SciPy solvers directly on an infinite canvas, compare operating corners and fault cases side by side, and co-engineer live with AI agents over MCP—reviewing every proposed edit as an interactive visual diff before it touches your design.

![Manifold Studio Slate Spatial Engineering Canvas](docs/images/hero-canvas.png)

---

## Three Primitives, Zero Tool Silos

Every Manifold workspace composes from **three primitives**:

1. **`Card`** — A live engineering sheet holding equations (`P = 10 ± 0.5 kW`), requirement gates (`T_j <= 125 degC`), alternate design tabs, redundancy counts (`N-1` active units), inline CSV part tables, or external solver outputs—layered across non-destructive `Base`, `Ink`, and `Live` planes.
2. **`Link`** — A typed signal or provenance wire connecting cards, symbols, or regions—carrying scalars, correlated `±` distributions, sweep/transient curves, or many-to-one bus rollups (`Sum`, `Max`, `Min`).
3. **`Case`** — A flat, inspectable overlay unifying operating corners, design options, agent proposals, and ordered mission-phase sequences (`Draft`, `Proposed`, `Adopted`, `Archived`).

Write uncertainties directly inline with `±` (for example `R_th = 1.2 ± 0.15 K/W`, `R_ds = 25 mOhm ± 10%`). Manifold propagates correlated `±` uncertainty across the full dependency graph—including coupled feedback loops—so shared noise cancels properly (`x - x == 0`) while requirement gates continuously report live pass/fail probabilities.

---

## Capabilities

- **3-Level Semantic Zoom & Auto-Organize:** Zoom smoothly from live equation sheets down to subsystem architecture blocks with automatic unit-checked budget rollups, bundled signal highways, drag-to-rearrange layout, load shedding (`M`), and `Alt+Hold` `N-1` fault probes. Press `Shift+L` (**Organize**) to lay out cards and subsystems left-to-right by signal flow.

![3-Level Semantic Zoom and Auto-Organize](docs/images/semantic-zoom-organize.gif)

- **Live Cases, 3-Tab Design Space Explorer & Mission Sequences:** Compare nominal, eclipse, fault, and playable mission-phase `Sequence` timelines (`28-Day Cycle`) directly on the canvas, or right-click any failing gate for guided multi-knob back-solving. Open **Explore** to inspect the multi-objective **Frontier**, drag a live crosshair across the continuous **2D Feasible Map** with its `0%` margin boundary, and probe ranked **Adversarial Stress Test** corners (`WCCA`, `N-1`, single-point faults)—previewing every point live on the canvas and adopting it as a `Case` in one click.

![Live Case Overlays and 3-Tab Design Space Explorer](docs/images/live-cases-and-pareto.gif)

- **Catalogs, Correlated Uncertainty & Live Transient Curves:** Query inline CSV part catalogs via `lookup()` and `interp()`, propagate correlated `±` tolerances through thermal and electrical stacks, plot live sweep and transient curves with limit lines (`min()`, `max()`, `mean()`, `at()` wired straight into gates), and render solver-generated SVG/PNG schematics on any card's `Base` plane.

![Inline CSV Catalog, Correlated Uncertainty Equations, and Live Transient Curve](docs/images/malleable-primitives-live.gif)

- **Live Human + Agent Co-Engineering:** Connect any MCP-capable agent to `manifoldd` and review its edits in the browser's **Proposal Diff** rail (`Preview`, `Focus`, `Apply`, `Dismiss`) with structural diffs, `before → after` value shifts, and gate transitions—protected by per-session Bearer auth, localhost-only CORS, and atomic disk persistence.

![Live Agent Proposal Diff Review with Canvas Preview and One-Click Apply](docs/images/agent-coengineering-live.gif)

- **Readable Engineering Typography & Themes:** Ships with `Studio Slate` plus 6 WCAG AA light/dark themes, native math subscripts/superscripts (`Q_reject` → `Qᵣₑⱼₑ𝒸ₜ`, `m²`), and crisp monochrome instrument chrome.
- **Out-of-Process Compute Plugins:** Attach allowlisted local Python, SciPy, FEA, or CAD solvers to any card tab with automatic upstream input resolution, SI unit verification, and content-hash caching.

---

## Built-in Presets & Examples

Open the web workspace to explore **3 built-in interactive presets** right out of the box (see [`docs/examples/README.md`](docs/examples/README.md) for details):

- **Lunar South Pole Power & Thermal** — Kilopower reactor + solar + 120 VDC bus + Stefan-Boltzmann radiator with correlated `±` uncertainty, multi-tab trade options, and `Nominal` vs `336h Night + Reactor-Out` cases.
- **22-Card Full Lunar Outpost** — Multi-subsystem architecture (`power`, `eclss`, `thermal`, `isru`, `comms`) with rolled-up mass/power budgets built for Semantic Zoom and Pareto exploration.
- **Robotics Harmonic Actuator Drive** — 48 V FOC inverter + BLDC motor + 100:1 harmonic drive showcasing inline CSV part catalog lookups (`STD-FET`, `PRO-GaN`, `ULTRA-SiC`), correlated `±` tolerances, and affine `°C` junction thermal limits.

---

## Quick Start

Prerequisites: **Rust (stable)** + `wasm32-unknown-unknown` + `wasm-pack`, **Node 24+**, and **Python 3** (for compute plugins).

```sh
# Install web dependencies & build WASM + CLI + Web UI
npm --prefix web ci
make build

# Run the local browser canvas (offline-first)
make dev
```

### Live Human + Agent Co-Engineering (`manifoldd` + MCP)

```sh
# 1. Initialize a portable `.manifold` workspace archive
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

### Export Design Review Reports & BOM Tables

Generate shareable Markdown design review reports or CSV budget/BOM tables directly from any `.manifold` archive (optionally scoped to a specific `--case` or written to `--out`):

```sh
./target/debug/manifold export workspace.manifold --format md --out design-review.md
./target/debug/manifold export workspace.manifold --format csv --out budget-table.csv
```

---

## Out-of-Process Compute Plugins (Python SDK)

Wrap any Python, NumPy, SciPy, FEA, or CAD routine with [`plugins/python-sdk/manifold_plugin.py`](plugins/python-sdk/manifold_plugin.py). Plugins run strictly from a human-configured `--plugins <registry.json>` allowlist and return SI-checked scalars, live sweep/transient curves, and optional SVG/PNG visual artifacts.

For example, [`plugins/python-sdk/examples/thermal_transient.py`](plugins/python-sdk/examples/thermal_transient.py) integrates a pulsed RC thermal ODE and returns peak/steady temperatures, a live `T_j_curve` time series, and an inline SVG response plot (alongside structural examples like [`plugins/python-sdk/examples/cantilever_beam.py`](plugins/python-sdk/examples/cantilever_beam.py)):

```python
from manifold_plugin import axis_series, block, svg_artifact

@block(
    id="thermal.transient_rc",
    name="Transient RC Thermal Duty-Cycle Solver",
    inputs=[("P_pulse", "W"), ("duty", "1"), ("period", "s"), ("R_th", "K/W"), ("C_th", "J/K"), ("T_amb", "degC")],
    outputs=[("T_peak", "degC"), ("T_steady_avg", "degC"), ("tau_th", "s"), ("T_j_curve", "degC")],
)
def solve_thermal_transient(inputs, _corner):
    ...
    return {
        "T_peak": (t_peak, "degC"),
        "T_steady_avg": (t_steady_avg, "degC"),
        "tau_th": (tau_th, "s"),
        "T_j_curve": axis_series(axis="time", x_values=times, values=temps, unit="degC", x_unit="s"),
        "artifacts": [svg_artifact("thermal_transient.svg", svg)],
    }
```

Inspect or test any plugin directly from the CLI:

```sh
./target/debug/manifold plugin --describe python3 plugins/python-sdk/examples/thermal_transient.py
./target/debug/manifold plugin --describe python3 plugins/python-sdk/examples/cantilever_beam.py
```

---

## Architecture & Workspace Layout

Manifold's core engine is written in **Rust** and compiles to both **WebAssembly** (driving a 60–120 fps immediate-mode Canvas2D web workspace kept under a strict `<= 8,000 LOC` TypeScript budget with zero math or solver logic in TS) and a **single native binary** (`manifold`) bundling the CLI, `manifoldd` HTTP+WebSocket daemon, universal 5-tool MCP server (`< 6 KB` schema), and out-of-process plugin host.

| Path | Role |
| --- | --- |
| `crates/manifold-units` | 8-component SI dimensional algebra, affine `°C`/`°F` vs `K`, compound unit parser/formatter |
| `crates/manifold-math` | Expression AST, scientific built-ins, inequality gates, correlated `±` ensemble evaluation |
| `crates/manifold-protocol` | Canonical `Card + Link + Case` + `CommandBatch` schema (`ts-rs` → `web/src/engine/generated/`) |
| `crates/manifold-graph` | Atomic `CommandBatch` engine, `Arc`-shared Undo/Redo, Sugiyama auto-layout, `impact_graph`, `.manifold` ZIP I/O |
| `crates/manifold-eval` | Topological DAG + Tarjan SCC solver, `Sequence` integrator, `prepare_edit`, `explore` (`sweep`, `sensitivity`, `solve_for`, `pareto`) |
| `crates/manifold-spatial` | R-tree hit testing, marquee queries, and link routing |
| `crates/manifold-wasm` | `wasm-bindgen` bridge (~0.2 ms scalar / ~1.0 ms 16-draw ensemble eval) |
| `crates/manifold-cli` | Unified `manifold` binary: `init`, `inspect`, `export`, `prepare`, `apply`, `serve` (`manifoldd`), `mcp`, `plugin` |
| `web/` | Thin immediate-mode Canvas2D spatial UI (`<= 8,000 LOC` budget, zero math/solver logic in TS) |
| `plugins/` | Zero-dependency `@block(...)` Python JSON-RPC 2.0 SDK, `registry.json`, and `thermal_transient.py` / `cantilever_beam.py` / `lunar_radiator.py` examples |

---

## Verification

```sh
make ci                 # Clean-room local mirror of .github/workflows/ci.yml (recommended before pushing)
make check              # Rust tests, clippy -D warnings, wasm32 check, WASM smoke, TS + Vite build
make check-ui-smoke     # Chromium + WASM canvas E2E (web/tests/e2e.mjs)
make check-browser-fast # Full Chromium E2E including live MCP -> manifoldd -> browser sync (web/tests/e2e-daemon.mjs)
```

[License (Apache-2.0)](LICENSE)
