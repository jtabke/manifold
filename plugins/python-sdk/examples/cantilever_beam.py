#!/usr/bin/env python3
"""Example Manifold v2 Compute Plugin: Euler-Bernoulli Cantilever Beam Solver."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from manifold_plugin import block


@block(
    id="structural.cantilever_beam",
    name="Cantilever Beam Deflection & Stress",
    version="0.1.0",
    inputs=[
        ("F", "N"),
        ("L", "m"),
        ("E", "Pa"),
        ("b", "m"),
        ("h", "m"),
    ],
    outputs=[
        ("delta_max", "m"),
        ("sigma_max", "Pa"),
    ],
)
def solve_beam(inputs, _corner):
    f = inputs.get("F", 1000.0)
    l = inputs.get("L", 1.0)
    e = inputs.get("E", 69e9)
    b = inputs.get("b", 0.04)
    h = inputs.get("h", 0.06)

    i_yy = (b * (h**3)) / 12.0
    delta = (f * (l**3)) / (3.0 * e * i_yy)
    sigma = (f * l * (h / 2.0)) / i_yy
    return {
        "delta_max": (delta, "m"),
        "sigma_max": (sigma, "Pa"),
    }


if __name__ == "__main__":
    solve_beam.serve_stdio()
