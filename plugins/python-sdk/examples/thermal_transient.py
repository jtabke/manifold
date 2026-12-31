#!/usr/bin/env python3
"""Example Manifold v2 Compute Plugin: Transient RC Thermal Duty-Cycle ODE Solver.

Integrates the lumped-capacitance thermal ODE:
    C_th * dT/dt = P_loss(t) - (T - T_amb) / R_th

under a periodic pulsed power duty cycle P_loss(t) in {P_pulse, 0}, returning:
  - T_peak (degC): peak temperature over the simulated window
  - T_steady_avg (degC): analytical steady-state cycle-average temperature
  - tau_th (s): RC thermal time constant (R_th * C_th)
  - T_j_curve (AxisSeries, degC vs s): full transient thermal trajectory
  - thermal_transient.svg (Base-plane visual artifact): crisp inline SVG response plot
"""

import math
import os
import sys
from typing import List

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from manifold_plugin import axis_series, block, svg_artifact


def _build_response_svg(
    times: List[float],
    temps_c: List[float],
    t_amb_c: float,
    t_peak_c: float,
    t_steady_c: float,
    tau_th: float,
    period: float,
    duty: float,
    n_cycles: int,
) -> str:
    w, h = 520, 260
    pad_l, pad_r, pad_t, pad_b = 58, 20, 32, 38
    plot_w = w - pad_l - pad_r
    plot_h = h - pad_t - pad_b

    t_max = times[-1] if times else 1.0
    y_min = min(t_amb_c, min(temps_c)) - 2.0
    y_max = max(t_peak_c, t_steady_c, t_amb_c + 5.0) + 4.0
    y_span = max(y_max - y_min, 1e-6)

    def sx(t: float) -> float:
        return pad_l + (t / t_max) * plot_w

    def sy(temp: float) -> float:
        return pad_t + (1.0 - (temp - y_min) / y_span) * plot_h

    # Shaded ON-duty pulse bands
    pulse_rects = []
    for k in range(n_cycles):
        x0 = sx(k * period)
        x1 = sx(min((k + duty) * period, t_max))
        if x1 > x0:
            pulse_rects.append(
                f'<rect x="{x0:.1f}" y="{pad_t}" width="{(x1 - x0):.1f}" height="{plot_h}" '
                f'fill="#f59e0b" fill-opacity="0.10"/>'
            )

    # Horizontal grid + y-axis ticks (4 levels)
    grid_lines = []
    for i in range(5):
        frac = i / 4.0
        yv = y_min + frac * y_span
        py = sy(yv)
        grid_lines.append(
            f'<line x1="{pad_l}" y1="{py:.1f}" x2="{w - pad_r}" y2="{py:.1f}" '
            f'stroke="#334155" stroke-width="0.7" stroke-dasharray="3,3"/>'
        )
        grid_lines.append(
            f'<text x="{pad_l - 8}" y="{py + 3.5:.1f}" text-anchor="end" '
            f'fill="#94a3b8" font-family="monospace" font-size="10">{yv:.0f} C</text>'
        )

    # Temperature polyline
    pts = " ".join(f"{sx(t):.1f},{sy(v):.1f}" for t, v in zip(times, temps_c))

    # Peak marker
    peak_idx = max(range(len(temps_c)), key=lambda i: temps_c[i])
    px_peak = sx(times[peak_idx])
    py_peak = sy(temps_c[peak_idx])

    # Ambient and steady-avg reference lines
    py_amb = sy(t_amb_c)
    py_avg = sy(t_steady_c)

    return (
        f'<svg viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        f'<rect x="0" y="0" width="{w}" height="{h}" rx="8" fill="#0f172a"/>'
        f'<text x="{pad_l}" y="20" fill="#e2e8f0" font-family="sans-serif" font-size="12" font-weight="600">'
        f'RC Thermal Transient · T_peak = {t_peak_c:.1f} C · tau = {tau_th:.1f} s</text>'
        f'{"".join(pulse_rects)}'
        f'{"".join(grid_lines)}'
        f'<line x1="{pad_l}" y1="{py_amb:.1f}" x2="{w - pad_r}" y2="{py_amb:.1f}" '
        f'stroke="#64748b" stroke-width="1" stroke-dasharray="4,3"/>'
        f'<line x1="{pad_l}" y1="{py_avg:.1f}" x2="{w - pad_r}" y2="{py_avg:.1f}" '
        f'stroke="#38bdf8" stroke-width="1" stroke-dasharray="5,3"/>'
        f'<polyline fill="none" stroke="#f97316" stroke-width="2" points="{pts}"/>'
        f'<circle cx="{px_peak:.1f}" cy="{py_peak:.1f}" r="3.5" fill="#ef4444" stroke="#fff" stroke-width="1"/>'
        f'<line x1="{pad_l}" y1="{pad_t}" x2="{pad_l}" y2="{h - pad_b}" stroke="#475569" stroke-width="1"/>'
        f'<line x1="{pad_l}" y1="{h - pad_b}" x2="{w - pad_r}" y2="{h - pad_b}" stroke="#475569" stroke-width="1"/>'
        f'<text x="{pad_l}" y="{h - 14}" fill="#94a3b8" font-family="monospace" font-size="10">0 s</text>'
        f'<text x="{pad_l + plot_w / 2:.1f}" y="{h - 14}" text-anchor="middle" '
        f'fill="#94a3b8" font-family="monospace" font-size="10">Time (s) · duty = {duty * 100:.0f}%</text>'
        f'<text x="{w - pad_r}" y="{h - 14}" text-anchor="end" '
        f'fill="#94a3b8" font-family="monospace" font-size="10">{t_max:.1f} s</text>'
        f'</svg>'
    )


@block(
    id="thermal.transient_rc",
    name="Transient RC Thermal Duty-Cycle Solver",
    version="0.1.0",
    inputs=[
        ("P_pulse", "W"),
        ("duty", "1"),
        ("period", "s"),
        ("R_th", "K/W"),
        ("C_th", "J/K"),
        ("T_amb", "degC"),
    ],
    outputs=[
        ("T_peak", "degC"),
        ("T_steady_avg", "degC"),
        ("tau_th", "s"),
        ("T_j_curve", "degC"),
    ],
)
def solve_thermal_transient(inputs, _corner):
    p_pulse = float(inputs.get("P_pulse", 120.0))
    duty_raw = float(inputs.get("duty", 0.4))
    period = float(inputs.get("period", 10.0))
    r_th = float(inputs.get("R_th", 0.8))
    c_th = float(inputs.get("C_th", 15.0))
    t_amb = float(inputs.get("T_amb", 25.0))

    if r_th <= 0.0 or c_th <= 0.0 or period <= 0.0:
        raise ValueError("R_th, C_th, and period must all be strictly positive.")
    if p_pulse < 0.0:
        raise ValueError("P_pulse must be non-negative.")

    warnings: List[str] = []
    duty = max(0.0, min(1.0, duty_raw))
    if abs(duty - duty_raw) > 1e-12:
        warnings.append(f"duty ({duty_raw:.3g}) clamped to [0, 1].")

    tau_th = r_th * c_th
    n_cycles = 5
    steps_per_cycle = 40
    total_steps = n_cycles * steps_per_cycle
    t_end = n_cycles * period
    dt = t_end / total_steps

    # Exact exponential integration of the linear RC ODE over each sub-step
    decay = math.exp(-dt / tau_th)
    times: List[float] = [0.0]
    temps: List[float] = [t_amb]
    t_cur = t_amb

    for step in range(total_steps):
        t_mid = (step + 0.5) * dt
        phase = (t_mid % period) / period
        p_inst = p_pulse if phase < duty else 0.0
        t_inf = t_amb + p_inst * r_th
        t_cur = t_inf + (t_cur - t_inf) * decay
        times.append((step + 1) * dt)
        temps.append(t_cur)

    t_peak = max(temps)
    t_steady_avg = t_amb + duty * p_pulse * r_th

    if t_end < 3.0 * tau_th:
        warnings.append(
            f"Simulated window ({t_end:.1f} s) is less than 3*tau_th ({3.0 * tau_th:.1f} s); "
            "transient may not yet have reached periodic steady state."
        )

    svg = _build_response_svg(
        times=times,
        temps_c=temps,
        t_amb_c=t_amb,
        t_peak_c=t_peak,
        t_steady_c=t_steady_avg,
        tau_th=tau_th,
        period=period,
        duty=duty,
        n_cycles=n_cycles,
    )

    return {
        "T_peak": (t_peak, "degC"),
        "T_steady_avg": (t_steady_avg, "degC"),
        "tau_th": (tau_th, "s"),
        "T_j_curve": axis_series(
            axis="time",
            x_values=times,
            values=temps,
            unit="degC",
            x_unit="s",
            label="Junction Temperature",
        ),
        "artifacts": [svg_artifact("thermal_transient.svg", svg)],
        "warnings": warnings,
    }


if __name__ == "__main__":
    solve_thermal_transient.serve_stdio()
