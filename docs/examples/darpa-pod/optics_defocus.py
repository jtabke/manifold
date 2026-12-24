"""Thermo-elastic optical defocus and spot size."""

import math


def evaluate(
    t_optics: "°C" = 40,
    t_ref: "°C" = 20,
    focal_length: "mm [25, 100]" = 50,
    cte_ppm: "1 [1, 25]" = 12,
    f_number: "1" = 2.0,
    wavelength_um: "um" = 0.85,
    valid=None,
) -> {
    "defocus_um": "um",
    "spot_rms_um": "um <= 15",
}:
    delta_t = t_optics - t_ref
    if valid:
        valid(
            "linear_cte",
            abs(delta_t) <= 60.0,
            f"|ΔT| = {abs(delta_t):.1f} K exceeds 60 K linear-CTE regime",
        )
        valid(
            "paraxial",
            f_number >= 1.4,
            f"f/{f_number:g} is faster than the f/1.4 paraxial blur model",
        )
    # Housing thermal expansion shifts focal plane: dL = f * CTE * dT (mm -> um).
    defocus_um = abs(focal_length * (cte_ppm * 1e-6) * delta_t) * 1e3
    # Geometric blur RMS + diffraction floor (Airy radius ~ 1.22 * lambda * f/#).
    geom_rms = defocus_um / (2.0 * math.sqrt(3.0) * f_number)
    diff_rms = 0.42 * wavelength_um * f_number
    spot_rms_um = math.hypot(geom_rms, diff_rms)
    return {
        "defocus_um": defocus_um,
        "spot_rms_um": spot_rms_um,
    }
