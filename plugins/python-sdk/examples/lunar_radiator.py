#!/usr/bin/env python3
"""Example Manifold v2 Compute Plugin: Lunar Vacuum Stefan-Boltzmann Radiator Solver."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from manifold_plugin import block

SIGMA = 5.670374419e-8  # W / (m^2 * K^4)


@block(
    id="thermal.lunar_radiator",
    name="Lunar Stefan-Boltzmann Radiator",
    version="0.1.0",
    inputs=[
        ("Q_reject", "W"),
        ("T_rad", "K"),
        ("T_sink", "K"),
        ("emissivity", "1"),
    ],
    outputs=[
        ("A_rad", "m^2"),
        ("q_flux", "W/m^2"),
    ],
)
def solve_radiator(inputs, corner):
    q_reject = inputs.get("Q_reject", 15000.0)
    t_rad = inputs.get("T_rad", 330.0)
    t_sink = inputs.get("T_sink", 250.0 if "noon" in corner else 40.0)
    eps = inputs.get("emissivity", 0.88)

    net_flux = eps * SIGMA * (t_rad**4 - t_sink**4)
    if net_flux <= 0:
        raise ValueError("Radiator temperature must exceed sink temperature.")
    area = q_reject / net_flux
    return {
        "A_rad": (area, "m^2"),
        "q_flux": (net_flux, "W/m^2"),
    }


if __name__ == "__main__":
    solve_radiator.serve_stdio()
