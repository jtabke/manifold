<p align="center">
  <img src="docs/images/manifold-aurora.svg" alt="Manifold" width="420">
</p>

<h1 align="center">Manifold</h1>
<p align="center"><strong>A bicycle for the engineering mind.</strong></p>
<p align="center">
  <a href="https://jeremytabke.com/manifold/"><strong>Launch Live Web Demo →</strong></a>
  &nbsp;·&nbsp;
  <a href="#quick-start">Install CLI</a>
  &nbsp;·&nbsp;
  <a href="docs/examples/README.md">Examples</a>
</p>

Hardware design breaks across four disconnected tools that drift out of sync by Friday: sizing lives in fragile spreadsheets, physics in ad-hoc scripts, architecture in static diagrams, and design reviews in stale slide decks.

**Manifold** unifies all four into one live, unit-checked, 64-draw uncertainty-propagating spatial workspace—keeping equations, architecture, 2D trade maps, stress tests, bench calibration, and AI co-engineering in lockstep at `< 1 ms` WASM speed.

![Manifold Studio Slate Spatial Engineering Canvas](docs/images/hero-canvas.png)

---

## Why Engineers Switch

| Today (Excel + Python + Visio + Slides) | With Manifold |
| --- | --- |
| **Guess inputs & re-run scripts** to hunt for a feasible operating point | **Navigate the entire 2D design space** live with `0%` constraint walls, Pareto frontiers, and multi-knob back-solving |
| **Discover stack-up & fault failures on the bench** when tolerances align | **Auto-hunt worst-case tolerances & `N-1` faults** via 64-draw correlated `±` propagation and ranked adversarial stress tests |
| **Rebuild diagrams & slide decks before every review** while files drift | **One click from live workspace to Git PR diffs & offline HTML reviews**—with AI agents proposing visual diffs you approve before they land |

---

## Three Primitives, Zero Tool Silos

Every Manifold workspace composes from **three irreducible primitives**:

1. **`Card`** — A live engineering sheet holding equations (`P = 10 ± 0.5 kW`), requirement gates (`T_j <= 125 degC`), alternate design tabs, redundancy counts (`N-1`), inline CSV part tables, or external solver outputs—layered across non-destructive `Base`, `Ink`, and `Live` planes.
2. **`Link`** — A typed signal or provenance wire connecting cards, symbols, or regions—carrying scalars, correlated `±` distributions, sweep/transient curves, or many-to-one bus rollups (`Sum`, `Max`, `Min`).
3. **`Case`** — A flat, inspectable overlay unifying operating corners, design options, agent proposals, and ordered mission-phase sequences (`Draft`, `Proposed`, `Adopted`, `Archived`).

---

## Capabilities

### Zoom from equations to system architecture—and untangle layouts in one keystroke

Collapse subsystems into rolled-up chips (`Card.parent_id`), wire signals with **Magnetic Unit-Typed Port Preview**, route orthogonal buses cleanly left-to-right, and reuse shared sub-assemblies across cards via **`TabFidelity::Linked`** tabs. Use **Bottleneck Radar** for a 1-click glide to the tightest gate, or probe `N-1` faults and shed loads interactively on the live schematic while every downstream gate updates in real time.

![3-Level Semantic Zoom and Auto-Organize](docs/images/semantic-zoom-organize.gif)

### Explore the entire feasible trade space—and pin live views onto the board

Compare nominal, fault, and playable mission-phase `Sequence` cases side by side with a **Synchronized `Sequence` Waveform Strip**, or right-click any failing gate for guided multi-knob back-solving. Drag a live crosshair across the **2D Feasible Map** (with labeled `0%` constraint walls and a `3σ` tolerance box), **pin live `2D Feasible Map` and `Flow & Budget Sankey` cards directly onto the drafting board at 60 fps**, explore the **LHS+Polish Multi-Objective Pareto** frontier (`minimize`/`maximize`), rank **Adversarial Stress Test** corners (`WCCA`, `N-1`, `SPOF`) alongside a **3σ Variance Tornado** inside the `Stress` tab, or **drop a bench telemetry CSV** onto a card for **live residual pills & one-click calibration**—adopting any point as a `Case` immediately.

![Live Case Overlays and 4-Tab Design Space Explorer](docs/images/live-cases-and-pareto.gif)

### Solve implicit physics, stateful RK4 transients, and correlated `±` tolerances in `< 1 ms`

Write inline tolerances (`R_th = 1.2 ± 0.15 K/W`, `R_ds = 25 mOhm ± 10%`), **native implicit equations** via `solve(residual, var, guess)`, **stateful RK4 transient integration** via `state(init, rate)` and `prev(sym, init)`, and inline CSV catalog & 2D bilinear map queries via `lookup()`, `interp()`, and `interp2d()`. Manifold propagates 64-draw correlated Latin Hypercube Sampling (`3σ` / `P05` / `P95`) through coupled Anderson-accelerated feedback loops so shared noise cancels properly (`x - x == 0`), wires live sweep and transient curves (`min()`, `max()`, `mean()`, `at()`) straight into requirement gates, and renders solver-generated SVG/PNG schematics directly on any card.

![Inline CSV Catalog, Correlated Uncertainty Equations, and Live Transient Curve](docs/images/malleable-primitives-live.gif)

### Co-engineer live with AI agents—with human-in-the-loop visual diffs

Connect any MCP-capable agent to `manifoldd` and review every proposed equation, link, or trade option in the browser's **Proposal Diff** rail (`Preview`, `Focus`, `Apply`, `Dismiss`) before it touches your design. Every proposal surfaces structural diffs, `before → after` value shifts, and gate transitions—guarded by per-session Bearer auth, localhost-only CORS by default (opt-in `--allow-origin`), and atomic disk persistence.

![Live Agent Proposal Diff Review with Canvas Preview and One-Click Apply](docs/images/agent-coengineering-live.gif)

### Also Built In

- **Fast Drafting & Traceability:** Inline equation/unit autocomplete, **inline equation error diagnostics & Formula X-Ray**, `SymbolMeta` & inline CSV quick-editors, stampable `$alias` blueprints, **1-click datasheet `[Crop]`** (`VisualLayer::Crop`) with **auto-`Provenance` wiring**, stale-link badges, and **`Verify & Re-pin`**, plus quick keyboard controls (`Shift+L` Organize, `Shift+F` Review Mode, `M` load-shed, `Alt+Hold` `N-1` fault probe).
- **Git-Native Persistence, Hardware CI & Offline HTML Reports:** Open and save diff-friendly canonical `.manifold.json` workspaces or portable `.manifold` ZIP archives and export Markdown/CSV tables transparently right in the browser or CLI, gate pull requests with **Git-native hardware CI** (`--check-gates --case all`), and export 100% offline interactive HTML design review reports (with inline SVG topology and a live `Case` switcher).
- **Readable Engineering Typography & Compute Plugins:** Ships with `Studio Slate` plus 6 WCAG AA light/dark themes, native math subscripts/superscripts (`Q_reject` → `Qᵣₑⱼₑ𝒸ₜ`, `m²`), and allowlisted local Python, SciPy, FEA, or CAD solvers with automatic upstream input resolution, SI unit verification, and content-hash caching.

---

## Built-in Presets & Examples

Open the web workspace to explore **3 built-in interactive presets** right out of the box (see [`docs/examples/README.md`](docs/examples/README.md) for details):

- **Lunar South Pole Power & Thermal** — Kilopower reactor + solar + 120 VDC bus + Stefan-Boltzmann radiator with correlated `±` uncertainty, multi-tab trade options, and `Nominal` vs `336h Night + Reactor-Out` cases.
- **22-Card Full Lunar Outpost** — Multi-subsystem architecture (`power`, `eclss`, `thermal`, `isru`, `comms`) with rolled-up mass/power budgets built for Semantic Zoom and Pareto exploration.
- **Robotics Harmonic Actuator Drive** — 48 V FOC inverter + BLDC motor + 100:1 harmonic drive showcasing inline CSV part catalog lookups (`STD-FET`, `PRO-GaN`, `ULTRA-SiC`), correlated `±` tolerances, and affine `°C` junction thermal limits.

---

## Quick Start

### 1. Try Instantly in Your Browser (Zero Install)

Open the static Rust/WASM web app on GitHub Pages: **[https://jeremytabke.com/manifold/](https://jeremytabke.com/manifold/)** (`https://jtabke.github.io/manifold/` redirects here) — runs the full `< 1 ms` physics engine, 2D Feasible Maps, 3σ Variance Tornado, transparent `.manifold` / `.manifold.json` open & save, Markdown/CSV export, and all 3 built-in presets 100% locally in your browser.

### 2. Install the Prebuilt `manifold` CLI Binary

```sh
# macOS (Apple Silicon / Intel) & Linux (x86_64) — verifies SHA256 automatically
curl -fsSL https://raw.githubusercontent.com/jtabke/manifold/main/scripts/install.sh | sh
```

Windows (`.zip`) and checksums are published on [GitHub Releases](https://github.com/jtabke/manifold/releases), or install from source via `make install` (`cargo install --path crates/manifold-cli`).

### 3. Develop Locally (One-Command Setup & Live Session)

Prerequisites: **Rust (stable)**, **Node 24+**, and **Python 3** (optional, for compute plugins).

```sh
# One-time setup: ensures wasm32 target + wasm-pack, installs web deps, builds everything
make setup

# Option A: Browser canvas only (offline-first WASM UI on http://127.0.0.1:4173)
make dev

# Option B: Full live co-engineering session (starts manifoldd + browser UI with tokenized URL)
make start

# Install `manifold` onto your PATH (~/.cargo/bin/manifold)
make install
```

### Live Human + Agent Co-Engineering (`manifoldd` + MCP)

```sh
# 1. Initialize a portable `.manifold` workspace archive (or `.manifold.json`)
manifold init workspace.manifold --id my-system

# 2. Start the authenticated local daemon (localhost-only CORS by default)
manifold serve workspace.manifold --port 7742 --plugins plugins/registry.json

#    To connect the hosted demo (https://jeremytabke.com/manifold/) to your local daemon,
#    explicitly opt its origin in with `--allow-origin`:
manifold serve workspace.manifold --port 7742 --plugins plugins/registry.json \
  --allow-origin https://jeremytabke.com
#    Open the printed `?daemon=...&token=...` URL on http://127.0.0.1:4173 or https://jeremytabke.com/manifold/

# 3. Connect any MCP-capable agent (Claude, Gemini, Codex, etc.)
manifold mcp workspace.manifold \
  --daemon http://127.0.0.1:7742 \
  --token <printed-token> \
  --plugins plugins/registry.json
```

### Git-Native Workspaces, Hardware CI & Shareable Design Reports

Every CLI command works transparently on both portable `.manifold` ZIP archives and Git-friendly canonical `.manifold.json` files, and `inspect`, `diff`, and `export` accept `--plugins <registry.json>` to evaluate allowlisted compute-plugin cards before running. Gate pull requests in CI across every operating case—returning exit code `0` on pass, `1` on requirement gate failure, or `2` on stale `Provenance`—enforce CAD mass drift budgets with `--max-drift-pct`, or export 100% offline interactive HTML design review reports (with inline SVG topology and a live `Case` switcher), canonical JSON, Markdown reviews, or CSV budget/BOM tables (optionally scoped to a specific `--case`):

```sh
# Git-Native Hardware CI (exit codes: 0 pass, 1 gate failure, 2 stale provenance)
manifold inspect workspace.manifold --check-gates --case all --plugins plugins/registry.json

# Semantic engineering PR diff (gate transitions, budget deltas, structural changes)
manifold diff base.manifold.json head.manifold.json --format md --fail-on-regression --plugins plugins/registry.json

# Hardware bridge: BOM rollups & Model vs. CAD drift (exit 1 if drift exceeds threshold)
manifold import workspace.manifold --bom kicad_bom.csv
manifold import workspace.manifold --cad cad_mass.json --max-drift-pct 5.0

# Portable `$alias` sub-assembly blueprints
manifold blueprint export workspace.manifold --cards card_a,card_b --out subassembly.blueprint.json
manifold blueprint stamp workspace.manifold subassembly.blueprint.json --dx 420 --dy 0

manifold export workspace.manifold --format html --plugins plugins/registry.json --out design-review.html
manifold export workspace.manifold --format json --out workspace.manifold.json
manifold export workspace.manifold --format md --out design-review.md
manifold export workspace.manifold --format csv --out budget-table.csv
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
manifold plugin --describe python3 plugins/python-sdk/examples/thermal_transient.py
manifold plugin --describe python3 plugins/python-sdk/examples/cantilever_beam.py
```

---

## Architecture & Workspace Layout

Manifold's core engine is written in **Rust** and compiles to both **WebAssembly** (driving a 60–120 fps immediate-mode Canvas2D web workspace kept under a strict `<= 8,000 LOC` TypeScript budget with zero math or solver logic in TS) and a **single native binary** (`manifold`) bundling the CLI, `manifoldd` HTTP+WebSocket daemon, universal 5-tool MCP server (`< 6 KB` schema), and out-of-process plugin host.

| Path | Role |
| --- | --- |
| `crates/manifold-units` | 8-component SI dimensional algebra, affine `°C`/`°F` vs `K`, compound unit parser/formatter |
| `crates/manifold-math` | Expression AST, scientific built-ins, inequality gates, correlated `±` ensemble evaluation |
| `crates/manifold-protocol` | Canonical `Card + Link + Case` + `CommandBatch` schema (`ts-rs` → `web/src/engine/generated/`) |
| `crates/manifold-graph` | Atomic `CommandBatch` engine, `Arc`-shared Undo/Redo, Sugiyama auto-layout, `impact_graph`, `.manifold` ZIP & canonical `.manifold.json` I/O |
| `crates/manifold-eval` | Topological DAG + Anderson-accelerated Tarjan SCC solver, native implicit `solve()`, stateful RK4 `Sequence` integrator, `prepare_edit`, `explore` (`sweep`, `sensitivity`, `solve_for`, `pareto`, `calibrate`) |
| `crates/manifold-spatial` | R-tree hit testing, marquee queries, and rounded-orthogonal link routing |
| `crates/manifold-wasm` | `wasm-bindgen` bridge (~0.2 ms scalar / `< 1 ms` 64-draw LHS ensemble eval) |
| `crates/manifold-cli` | Unified `manifold` binary: `init`, `inspect`, `diff`, `import`, `blueprint`, `export`, `prepare`, `apply`, `serve` (`manifoldd`), `mcp`, `plugin` |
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
