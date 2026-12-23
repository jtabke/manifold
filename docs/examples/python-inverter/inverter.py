"""1U inverter cooling and cost, as a plain Python model.

`track(name, value)` is optional. It lets Manifold ask how wrong that result may be
before the verdict changes. Numbers are illustrative, not a validated design.
"""

from math import exp


def evaluate(x, track):
    p_loss = track("p_loss", x["i_load"] ** 2 * x["r_ds"] + 8)
    # Constant tip speed: airflow follows radius squared, laminar cooling its root.
    r_th = track("r_th", x["r_th_base"] * (80 / x["w_sink"]) * (30 / x["r_fan"]))
    steady = x["t_amb"] + p_loss * r_th
    # First-order rise over a 90 s surge at 1.8 times the continuous loss.
    settled = 1 - exp(-90 / (r_th * x["c_th"]))
    return {
        "t_junction": steady,
        "t_peak": x["t_amb"] + 1.8 * p_loss * r_th * settled,
        "fan_gap": 90 - x["w_sink"] / 2 - x["r_fan"],
        "bom_cost": 12 * 0.008 / x["r_ds"]
        + 10 * 0.55 / x["r_th_base"]
        + 8 * x["w_sink"] / 80,
    }
