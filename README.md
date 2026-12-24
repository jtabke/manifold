<p align="center">
  <img src="apps/canvas/public/manifold-aurora.svg" alt="Manifold" width="420">
</p>

<h1 align="center">Manifold</h1>
<p align="center"><strong>A bicycle for the engineering mind.</strong></p>
<p align="center">
  An open-source, local-first multi-domain engineering canvas where symbolic equations with units, polymorphic architectures, parametric 2D geometry, transient ODEs, multi-objective Pareto solvers, and OTS part catalogs compute together live.
</p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="#inverse-design-across-operating-corners">Joint Solver</a> ·
  <a href="#curved-pareto-frontiers--7-ms-monte-carlo-yield">Pareto & Yield</a> ·
  <a href="#direct-manipulation-2d-cad--live-transient-odes">2D CAD & ODEs</a> ·
  <a href="#mixed-discrete--continuous-ots-bom-synthesis">BOM Synthesis</a> ·
  <a href="docs/README.md">Guides</a> ·
  <a href="#agent-native-cli--mcp">CLI & MCP</a>
</p>

---

## One live multi-domain canvas — swap architectures, drag 2D geometry, verify every gate

Hardware teams normally split one system across disconnected spreadsheets, CAD sketches, transient thermal/battery scripts, and vendor BOM tables. In Manifold, every domain runs live on one compiled graph.

Watch an **eVTOL Multi-Architecture** trade study swap **`Li-Ion Battery` → `Series Hybrid`** (cutting energy mass in half), morph the 2D layout to **`Quad 4×`** to catch a real rotor–rotor collision, apply the 1-click **`Fix: Tilt 2×`** recovery, drag the 2D rotor rim live to cut hover power while resizing the transport box to pass **`6/6` unified gates**, and switch into full-bleed **Executive Review Mode (`P`)**.

![eVTOL Multi-Architecture Workbench: swapping Series Hybrid propulsion, morphing 2D Quad 4x geometry to catch a rotor clash, dragging the 2D rotor rim live across hover physics and a 5-segment transient mission ODE, and entering Executive Review Mode with 6/6 gates passing.](docs/images/hero-evtol-architecture.gif)

**Try this exact workspace:** Drag [`evtol-multi-architecture.manifold`](docs/examples/evtol-multi-architecture.manifold) onto the canvas or pick **eVTOL / Drone Trade** from the starter gallery.

---

## Run locally

From the repository root, with **Python 3.11+**, **Node 22.18+**, and npm:

```sh
npm ci
npm run dev
```

Open [Manifold](http://127.0.0.1:58311/). Pick any built-in starter workbench (`eVTOL / Drone Trade`, `1U Power Inverter`, `2-Stage Rocket Δv`, or `Drive + Spar CAD`), drag any `.manifold` file from [`docs/examples/`](docs/examples/evtol-multi-architecture.manifold), or click any blank spot to type equations with units. No AI credentials or cloud accounts are required. If startup fails, run `npm run doctor` or see the [development guide](docs/development/README.md).

---

## Inverse design across operating corners

Most engineering tools only run *forward* — tweak an input, check if something broke, repeat. Manifold evaluates **multiple operating corners** (`Original` vs. `Hot-Ambient 58°C`) with inline **`% vs Orig` delta chips** and ghosted baseline overlays, then lets the **Unified Joint Solver** compute and commit the minimum-effort fix across **Math + 2D Clearances + Transient ODEs** in one click (or flag an **IIS contradiction / required physics breakthrough** when a brief is infeasible).

![Hovering p_loss illuminates live causal traces, flipping to Hot-Ambient 58°C exposes an ODE thermal failure with inline delta chips, and 1-click Commit Fix resolves all 10/10 unified gates.](docs/images/hero-unified-solve.gif)

**Open this exact demo:** [`inverter-unified-solve.manifold`](docs/examples/inverter-unified-solve.manifold)

---

## Curved Pareto frontiers & 7 ms Monte Carlo yield

Optimizing straight to a deterministic limit puts hardware on a **50% manufacturing yield cliff**. Drop a live **Design Space** card onto any equation for a curved 2D feasible/infeasible contour map, N-D optimization, **curved multi-objective Pareto frontiers** with clickable knee diamonds (`Low mass`, `Balanced knee`, `Min stress`), ranked **Sensitivity Tornadoes**, and a compiled **2,000-draw Monte Carlo yield & Cpk engine** running in ~7 ms right in the browser.

![Cantilever Wing Spar at 100% scale: curved 2D feasible contour map, N-D optimizer, sweeping Stress vs. Mass Pareto frontier with clickable knee diamonds, Tornado sensitivity drivers, and 100.0% Pass Yield 2,000-draw Monte Carlo distribution in 7.1 ms.](docs/images/multi-objective-pareto-margins.gif)

**Open this exact demo:** [`cantilever-wing-spar-pareto.manifold`](docs/examples/cantilever-wing-spar-pareto.manifold)

---

## Direct-manipulation 2D CAD & live transient ODEs

Drag glowing resize handles directly inside a **Parametric 2D Blueprint** to trigger real-time interference detection while thermal equations and multi-phase **State-Space Duty-Cycle ODE** curves bend on the same frame. Click anywhere on an ODE waveform to pin a vertical comparison crosshair against your baseline operating corner.

![Dragging the 2D heatsink handle triggers live crimson clearance interference, updates thermal resistance and junction temperature, and pins a baseline comparison crosshair on the transient ODE waveform.](docs/images/parametric-2d-ode-live.gif)

**Open this exact demo:** [`thermal-enclosure-2d-ode.manifold`](docs/examples/thermal-enclosure-2d-ode.manifold)

---

## Mixed discrete + continuous OTS BOM synthesis

Real hardware isn't purely continuous — you can't order a 4.37 mΩ MOSFET. Drop vendor part catalogs (`MOSFET Catalog`, `Heatsink Catalog`) as CSV tables on the canvas and let the **Discrete BOM Synthesizer** sweep every off-the-shelf part combination alongside continuous geometry auto-sizing, checking **Math + 2D + ODE gates** together on a buildable Pareto frontier.

![Previewing and committing Pareto-optimal OTS MOSFET and Heatsink combinations updates all worksheet parameters and thermal margins together with live causal traces from the catalogs.](docs/images/bom-synthesizer-pareto.gif)

**Open this exact demo:** [`ots-bom-synthesizer.manifold`](docs/examples/ots-bom-synthesizer.manifold)

---

## Tolerance maps & empirical bench reality

### Verify margin under component and supply variation

Turn any worksheet into a **Design Map** across thousands of voltage and tolerance combinations ([heater selection guide](docs/guides/heater-selection.md) · [`heater-selection.manifold`](docs/guides/heater-selection.manifold)):

![The 12 Ω heater exceeds the upper limit, the 15 Ω heater misses the lower limit, and the 13 Ω heater passes both extremes.](docs/images/heater-selection.gif)

### Calibrate models directly against bench telemetry

Drop raw test CSVs (like this [simulated heater run](docs/guides/heater-cycle.csv)) onto the canvas to cross-filter histograms, scatter plots, and raw rows ([CSV study guide](docs/guides/csv-study.md)), generate compiled `interp()` lookup curves, or calibrate worksheet model parameters directly to bench measurements ([live table guide](docs/guides/live-table.md#fit-a-worksheet-model)).

![Linked charts and source rows for 29 of 81 readings in a simulated heater run.](docs/images/linked-measurements.png)

---

## Agent-native (CLI & MCP)

Every meaningful capability on the canvas — inspecting equations, evaluating gates, running joint solves, sweeping BOMs, and editing parameters — executes through the same validated domain commands, Undo rules, and portable `.manifold` format with human-owned trust controls:

- **From a question:** Type what you want to decide. The agent builds an [answer page](docs/guides/canvas.md#ask-a-question-and-check-the-answer) that shows its choice, what the choice depends on and where it stops working.
- **On a `.manifold` file:** [Install the tools](docs/guides/agent-tools.md) and use the [CLI](docs/reference/cli.md) to inspect, edit, diff, and compute reviewable candidate files. See the [agent guide](docs/guides/agents.md) and [bundled skill](.agents/skills/manifold/SKILL.md).
- **On a live canvas:** [Connect an MCP client](docs/guides/agent-tools.md#use-an-installed-agent-from-the-canvas) with explicit read/write grants ([MCP reference](docs/reference/mcp.md)), or use the optional built-in [canvas assistant](docs/guides/canvas.md#ask-the-canvas-assistant-experimental).
- **On a Python model:** Keep the model in Python and run the same checks with [`check-model`](docs/reference/cli.md#python-models): what fails, what would flip the result, and what was not checked. Or put it on the canvas as a [live block](docs/guides/canvas.md#use-a-python-model).
- **Headless TypeScript API:** Build custom pipelines or CI verification without a browser using the [Headless & Agent API](docs/reference/headless-api.md) and [reusable foundation](packages/foundation/README.md).

> **Early prototype.** Built-in workbenches and example `.manifold` files illustrate software behavior, not certified engineering designs. Always verify assumptions, units, and margins independently.

---

## Develop and contribute

```sh
npm run typecheck   # Fast type feedback, without a bundle
npm run check       # Repository, docs, Python, types, unit tests and builds
npm run verify      # Also runs browser workflows; install Chromium first
```

Start with [Contributing](CONTRIBUTING.md), the [repository map](docs/repository.md), [canvas guide](docs/guides/canvas.md), and [extension patterns](docs/design/canvas-extension-patterns.md).

[Vision](docs/vision.md) · [Interaction design](docs/interaction-design.md) · [Browse all guides](docs/README.md) · [Apache-2.0 license](LICENSE)
