# Manifold Examples, Built-in Presets & Compute Plugins

## Built-in Interactive Presets (`web/src/engine/lunarStarter.ts`)

| Preset | Export | Domain | Highlights |
| --- | --- | --- | --- |
| **Lunar South Pole Base** | `seedLunarBase` | Aerospace / Power & Thermal | 4-card Kilopower FSP + Solar + 120 VDC Bus + Stefan-Boltzmann radiator (`T_rad^4 - T_sink^4`), correlated `±` uncertainty, multi-tab trade options, and 3 Cases (`Nominal`, `336h Night + Reactor-Out`, `Uprated 12kWe (Night N-1)`). |
| **Lunar South Pole Outpost (22-Card)** | `seedFullOutpost` | Multi-Subsystem Architecture | 22 cards across 5 subsystems (`power`, `eclss`, `thermal`, `isru`, `comms`) with dynamic `mass` rollups, Stefan-Boltzmann radiator sizing, and `Nominal Day` vs `336h Eclipse + FSP N-1` Cases for Semantic Zoom and Pareto exploration. |
| **Robotics Harmonic Actuator Drive** | `seedActuatorDrive` | Mechatronics / Power Electronics | 6-card 48V FOC inverter + BLDC motor + 100:1 harmonic drive showcasing inline CSV catalog `lookup()` (`STD-FET`, `PRO-GaN`, `ULTRA-SiC`), correlated `±` winding/bus uncertainty, affine `degC` thermal stack (`T_j <= 125 degC`), and 3 Cases. |

## Compute Plugins (`plugins/`)

Compute plugins run strictly from a human-configured `--plugins <registry.json>` allowlist (`plugins/registry.json`) via the Python SDK (`plugins/python-sdk/manifold_plugin.py`):

| Plugin ID | Source | Description |
| --- | --- | --- |
| `structural.cantilever_beam` | `plugins/python-sdk/examples/cantilever_beam.py` | Euler-Bernoulli cantilever beam tip deflection, bending stress, and axial stress profile (`AxisSeries`). |
| `thermal.lunar_radiator` | `plugins/python-sdk/examples/lunar_radiator.py` | Radiative heat rejection and temperature-vs-flux curve (`AxisSeries`) for lunar radiator sizing. |

Run a registered plugin from the CLI:

```bash
manifold plugin list --plugins plugins/registry.json
```
