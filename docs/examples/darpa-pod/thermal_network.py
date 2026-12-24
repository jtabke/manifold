"""Transient thermal network driven by a power duty profile."""

import math


def evaluate(
    duty_profile: "data" = None,
    p_heat: "W" = 39.5,
    t_amb: "°C" = 25,
    r_sink: "K/W [0.25, 1.5]" = 0.65,
    c_th: "J/K" = 95,
    optics_coupling: "1" = 0.55,
) -> {
    "t_peak": "°C <= 85",
    "t_optics": "°C",
    "temp_trace": "data",
}:
    tau = max(1e-3, r_sink * c_th)
    if isinstance(duty_profile, dict) and duty_profile.get("t_s") and duty_profile.get("p_w"):
        ts = [float(v) for v in duty_profile["t_s"]]
        ps = [float(v) for v in duty_profile["p_w"]]
    else:
        ts = [i * 5.0 for i in range(25)]
        ps = [p_heat] * len(ts)

    # Periodic steady-state start after 3 warm-up cycles over the profile.
    t_node = t_amb + p_heat * r_sink * 0.6
    trace = []
    for cycle in range(4):
        trace = [t_node]
        for i in range(1, len(ts)):
            dt = max(0.0, ts[i] - ts[i - 1])
            t_inf = t_amb + ps[i - 1] * r_sink
            t_node = t_inf + (t_node - t_inf) * math.exp(-dt / tau)
            trace.append(t_node)

    t_peak = max(trace)
    t_avg = sum(trace) / len(trace)
    t_optics = t_amb + optics_coupling * (t_avg - t_amb)
    return {
        "t_peak": t_peak,
        "t_optics": t_optics,
        "temp_trace": {"t_s": ts, "t_c": trace},
    }
