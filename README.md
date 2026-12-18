<p align="center">
  <img src="apps/canvas/public/manifold-aurora.svg" alt="Manifold" width="420">
</p>

<h1 align="center">Manifold</h1>
<p align="center"><strong>A bicycle for the engineering mind.</strong></p>
<p align="center">
  An open-source, local-first engineering canvas where symbolic equations with units, parametric 2D geometry, transient duty-cycle ODEs, and OTS component catalogs compute together live.
</p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="#multi-objective-optimization-pareto-frontiers--monte-carlo-yield">Pareto & Margins</a> ·
  <a href="#direct-manipulation-2d-cad--live-transient-odes">2D CAD & ODEs</a> ·
  <a href="#discrete-ots-bom-synthesis--pareto-frontiers">BOM Synthesis</a> ·
  <a href="docs/README.md">Guides & Docs</a> ·
  <a href="#agent-native-cli--mcp">Connect an Agent</a>
</p>

---

## Equations, 2D clearances & transient ODEs — solved together in one click

Most hardware tools split your system across disconnected spreadsheets, CAD sketches, thermal scripts, and vendor PDFs. In Manifold, every domain lives on one live graph.

Hover any equation to illuminate its **causal signal traces**, flip operating corners (`Original` → `Hot-Ambient 58°C`) to see **live inline deltas** and worst-case transient thermal violations, then let the **Unified Joint Solver** compute and commit the minimum-effort fix across all math, 2D clearance, and ODE gates at once.

![Hovering p_loss lights up live causal traces, switching to Hot-Ambient 58°C exposes an ODE thermal failure, and 1-click Commit Fix solves all 10/10 unified gates.](docs/images/hero-unified-solve.gif)

---

## Run locally

From the repository root, with **Python 3.11+**, **Node 22.18+**, and npm:

```sh
npm ci
npm run dev
```

Open [Manifold](http://127.0.0.1:58311/). Pick any built-in starter workbench (`1U Power Inverter`, `eVTOL / Drone Trade`, `2-Stage Rocket Δv`, or `Drive + Spar CAD`) to explore immediately, or click any blank spot on the canvas and start typing equations with units. No AI credentials or cloud accounts are required. If startup fails, run `npm run doctor` or see the [development guide](docs/development/README.md).

---

## Multi-objective optimization, Pareto frontiers & Monte Carlo yield

Optimizing straight to a deterministic limit often leaves you sitting on a **50% manufacturing yield cliff**. Manifold's live **Design Space** card pairs an N-D multi-variable optimizer with **curved multi-objective Pareto frontier & knee-point discovery**, ranked **sensitivity tornadoes & margin budgets**, and a compiled **2,000-draw Monte Carlo yield engine** running in ~7 ms right in the browser.

On this **Cantilever Wing Spar**, watch a single click optimize across the curved stress/deflection contour map, run **`Find Frontier`** to trace the full **Stress vs. Mass Pareto frontier** with automatic **`Low mass`**, **`Balanced knee`**, and **`Min stress`** diamonds, inspect sensitivity drivers, and verify **`100.0%` Pass Yield** under ±3% manufacturing variation.

![Cantilever Wing Spar study at 100% scale: curved 2D feasible contour map, N-D optimization, sweeping Stress vs. Mass Pareto frontier with clickable knee diamonds, Tornado sensitivity drivers, and 2,000-draw 100% Pass Yield Monte Carlo distribution in 7 ms.](docs/images/multi-objective-pareto-margins.gif)

---

## Direct-manipulation 2D CAD & live transient ODEs

Drag glowing resize handles directly inside a **Parametric 2D Blueprint** and watch clearances detect overlaps in real time while thermal resistance, junction temperature, and multi-phase **State-Space Duty-Cycle ODE** curves respond smoothly on the same frame. Click anywhere on an ODE waveform to pin a vertical comparison crosshair against your baseline corner.

![Dragging the 2D heatsink handle triggers live clearance interference detection, updates thermal equations, and bends the transient ODE waveform with a pinned baseline comparison crosshair.](docs/images/parametric-2d-ode-live.gif)

---

## Discrete OTS BOM synthesis & Pareto frontiers

Drop real part catalogs (`MOSFET Catalog`, `Heatsink Catalog`) as CSV tables on the canvas and let the **Discrete BOM Synthesizer** sweep every discrete component combination alongside continuous geometry sizing — verifying **Math + 2D + ODE gates** simultaneously. Preview any candidate on the Pareto frontier before committing it to your worksheet.

![Previewing and committing Pareto-optimal OTS MOSFET and Heatsink combinations updates all parameters, 2D enclosure packaging, and peak ODE junction temperatures together.](docs/images/bom-synthesizer-pareto.gif)

---

## Multi-architecture systems & aerospace trade studies

Compose reusable subsystem models with **polymorphic architecture variants** (such as `Single / Tiltrotor` vs. `Coaxial Rotor` or `Li-Ion Battery` vs. `Jet-A Fuel` vs. `Series Hybrid`), chained multi-segment mission profiles, and parametric general-arrangement blueprints — all verified by one unified gate scorecard.

![eVTOL Multi-Architecture Workbench combining polymorphic rotor and energy store models, a parametric 2D aircraft blueprint, a 5-segment transient mission timeline, and a unified 6/6 gate scorecard.](docs/images/workbench-evtol.png)

---

## Polymorphic architectures, command-bar speed (`Ctrl+K`) & Executive Review (`P`)

Swap subsystem architectures live on the canvas — switching `Single / Tiltrotor` → **`Coaxial Rotor`** and `Li-Ion Battery` → **`Series Hybrid`** while the parametric 2D aircraft blueprint and 5-segment VTOL mission ODE recompute instantaneously. Press **`Ctrl+K`** to jump to any variable or live gate, or press **`P`** (**Review**) to strip away authoring chrome into **Live Executive Review Mode**.

![Switching polymorphic Coaxial Rotor and Series Hybrid variants on the eVTOL workbench, filtering live variables via the Ctrl+K command bar, and toggling distraction-free Live Executive Review Mode.](docs/images/command-bar-and-review.gif)

---

## Tolerance maps & empirical bench data

### Verify margin under component and supply variation

When nominal calculations pass but real-world tolerances bite, turn any worksheet into a **Design Map** across thousands of operating combinations ([try the heater selection guide](docs/guides/heater-selection.md) or drag [`heater-selection.manifold`](docs/guides/heater-selection.manifold) onto the canvas):

![The 12 Ω heater exceeds the upper limit, the 15 Ω heater misses the lower limit, and the 13 Ω heater passes both extremes.](docs/images/heater-selection.gif)

### Calibrate models directly against test telemetry

Drop any local CSV (like this [simulated heater run](docs/guides/heater-cycle.csv)) onto the canvas to cross-filter histograms, scatter plots, and raw rows ([CSV study guide](docs/guides/csv-study.md)), fit compiled `interp()` lookup curves, or calibrate worksheet model parameters directly against bench measurements ([live table guide](docs/guides/live-table.md#fit-a-worksheet-model)).

![Linked charts and source rows for 29 of 81 readings in a simulated heater run.](docs/images/linked-measurements.png)

---

## Agent-native (CLI & MCP)

Every meaningful capability on the canvas — inspecting equations, evaluating gates, running joint solves, sweeping BOMs, and editing parameters — is exposed through validated domain commands with Undo safety and human-owned trust boundaries:

- **On a `.manifold` file:** [Install the tools](docs/guides/agent-tools.md) and use the [CLI](docs/reference/cli.md) to inspect, edit, diff, and compute reviewable candidate files. See the [agent guide](docs/guides/agents.md) and [bundled skill](.agents/skills/manifold/SKILL.md).
- **On a live canvas:** [Connect an MCP client](docs/guides/agent-tools.md#use-an-installed-agent-from-the-canvas) with explicit read/write grants ([MCP reference](docs/reference/mcp.md)), or use the optional built-in [canvas assistant](docs/guides/canvas.md#ask-the-canvas-assistant-experimental).
- **Headless TypeScript API:** Build custom pipelines or CI checks without a browser using the [Headless & Agent API](docs/reference/headless-api.md) and [reusable foundation](packages/foundation/README.md).

> **Early prototype.** Built-in workbenches and examples illustrate software behavior, not certified engineering designs. Always verify assumptions, units, and margins independently.

---

## Develop and contribute

```sh
npm run typecheck   # Fast type feedback, without a bundle
npm run check       # Repository, docs, Python, types, unit tests and builds
npm run verify      # Also runs browser workflows; install Chromium first
```

Start with [Contributing](CONTRIBUTING.md), the [repository map](docs/repository.md), [canvas guide](docs/guides/canvas.md), and [extension patterns](docs/design/canvas-extension-patterns.md).

[Vision](docs/vision.md) · [Interaction design](docs/interaction-design.md) · [Browse all guides](docs/README.md) · [Apache-2.0 license](LICENSE)
