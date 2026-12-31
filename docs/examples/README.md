# Manifold Examples, Built-in Presets & Compute Plugins

## Built-in Interactive Presets (`web/src/engine/lunarStarter.ts`)

| Preset | Export | Domain | Highlights |
| --- | --- | --- | --- |
| **Lunar South Pole Base** | `seedLunarBase` | Aerospace / Power & Thermal | 4-card Kilopower FSP + Solar + 120 VDC Bus + Stefan-Boltzmann radiator (`T_rad^4 - T_sink^4`), correlated `±` uncertainty, multi-tab trade options, overlay cases (`Nominal`, `336h Night + Reactor-Out`, `Uprated 12kWe (Night N-1)`, `Dawn Warmup`, `Eclipse Nominal`), and a `28-Day Cycle` `Sequence` case. |
| **Lunar South Pole Outpost (22-Card)** | `seedFullOutpost` | Multi-Subsystem Architecture | 22 cards across 5 subsystems (`power`, `eclss`, `thermal`, `isru`, `comms`) with dynamic `mass` rollups, Stefan-Boltzmann radiator sizing, and `Nominal Day` vs `336h Eclipse + FSP N-1` Cases for Semantic Zoom and Pareto exploration. |
| **Robotics Harmonic Actuator Drive** | `seedActuatorDrive` | Mechatronics / Power Electronics | 6-card 48V FOC inverter + BLDC motor + 100:1 harmonic drive showcasing inline CSV catalog `lookup()` (`STD-FET`, `PRO-GaN`, `ULTRA-SiC`), correlated `±` tolerances, affine `degC` thermal stack (`T_j <= 125 degC`), and 3 Cases (`STD-FET (Baseline)`, `PRO-GaN Upgrade`, `ULTRA-SiC Peak`). |

## Compute Plugins (`plugins/`)

Compute plugins run strictly from a human-configured `--plugins <registry.json>` allowlist (`plugins/registry.json`) via the Python SDK (`plugins/python-sdk/manifold_plugin.py`). All three example plugins below are registered in `plugins/registry.json`:

| Plugin ID | Source | Inputs | Outputs & Artifacts |
| --- | --- | --- | --- |
| `structural.cantilever_beam` | `plugins/python-sdk/examples/cantilever_beam.py` | `F` (`N`), `L` (`m`), `E` (`Pa`), `b` (`m`), `h` (`m`) | Euler-Bernoulli scalar tip deflection `delta_max` (`m`) and max bending stress `sigma_max` (`Pa`). |
| `thermal.lunar_radiator` | `plugins/python-sdk/examples/lunar_radiator.py` | `Q_reject` (`W`), `T_rad` (`K`), `T_sink` (`K`), `emissivity` (`1`) | Stefan-Boltzmann scalar radiator area `A_rad` (`m^2`) and net heat flux `q_flux` (`W/m^2`); `T_sink` defaults to `250 K` when `corner` contains `"noon"` (`40 K` otherwise). |
| `thermal.transient_rc` | `plugins/python-sdk/examples/thermal_transient.py` | `P_pulse` (`W`), `duty` (`1`), `period` (`s`), `R_th` (`K/W`), `C_th` (`J/K`), `T_amb` (`degC`) | Pulsed lumped-capacitance RC thermal ODE scalars `T_peak` (`degC`), `T_steady_avg` (`degC`), `tau_th` (`s`), transient time-series `T_j_curve` (`AxisSeries`, `degC` vs `s`), and an inline SVG response plot (`thermal_transient.svg`). |

### Inspecting & Running Plugins from the CLI

```sh
# Describe a plugin's manifest (ID, version, input/output ports, SI units)
manifold plugin --describe python3 plugins/python-sdk/examples/cantilever_beam.py
manifold plugin --describe python3 plugins/python-sdk/examples/lunar_radiator.py
manifold plugin --describe python3 plugins/python-sdk/examples/thermal_transient.py

# Run a plugin directly with SI-checked inputs
manifold plugin --plugin-id structural.cantilever_beam \
  --inputs '{"F":{"value":1000,"unit":"N"},"L":{"value":1.0,"unit":"m"}}' \
  python3 plugins/python-sdk/examples/cantilever_beam.py

manifold plugin --plugin-id thermal.transient_rc \
  --inputs '{"P_pulse":{"value":120,"unit":"W"},"duty":{"value":0.4,"unit":"1"},"period":{"value":10,"unit":"s"}}' \
  python3 plugins/python-sdk/examples/thermal_transient.py

# Evaluate plugin-backed cards in a workspace via the human-configured allowlist
manifold inspect workspace.manifold --check-gates --case all --plugins plugins/registry.json
manifold diff base.manifold.json head.manifold.json --plugins plugins/registry.json
manifold export workspace.manifold --format html --plugins plugins/registry.json --out design-review.html
manifold serve workspace.manifold --port 7742 --plugins plugins/registry.json
```

### Discovering & Running Registered Plugins via MCP

When `manifold mcp` runs with `--plugins plugins/registry.json` (or connects to a `manifoldd` started with `--plugins plugins/registry.json`), agents inspect and execute allowlisted plugins through the `run_plugin` MCP tool:

- List & describe all registered plugins: `run_plugin({ "action": "describe" })` (or pass `"pluginId": "thermal.transient_rc"` for a single manifest)
- Evaluate a plugin-backed card with live upstream inputs: `run_plugin({ "action": "evaluate", "cardId": "<card-id>" })` (or pass `"pluginId"` + `"inputs"`)
