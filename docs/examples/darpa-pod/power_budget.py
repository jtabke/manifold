"""Pod power budget and mission heat profile."""


def evaluate(
    duty: "1 [0.1, 0.9]" = 0.45,
    p_peak: "W [20, 120]" = 65,
    p_idle: "W" = 10,
    eta_reg: "1" = 0.88,
    period: "s" = 120,
) -> {
    "p_avg": "W <= 60",
    "p_heat": "W",
    "duty_profile": "data",
}:
    steps = 24
    t_s = [i * period / steps for i in range(steps + 1)]
    on_time = duty * period
    p_w = [p_peak if ti < on_time else p_idle for ti in t_s]
    p_avg = duty * p_peak + (1.0 - duty) * p_idle
    p_heat = p_avg / eta_reg
    return {
        "p_avg": p_avg,
        "p_heat": p_heat,
        "duty_profile": {"t_s": t_s, "p_w": p_w},
    }
