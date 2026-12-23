"""Unit and CLI contract tests for Manifold's local Python external compute worker."""

from __future__ import annotations

import json
import math
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import external_compute as ec


WORKER_PATH = Path(__file__).resolve().parents[1] / "external_compute.py"


def _run_cli(args: list[str], stdin_bytes: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        [sys.executable, "-I", str(WORKER_PATH), *args],
        input=stdin_bytes,
        capture_output=True,
        timeout=15,
        check=False,
    )


class CapabilitiesAndCliTests(unittest.TestCase):
    def test_capabilities_cli_contract(self) -> None:
        proc = _run_cli(["--capabilities"])
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        data = json.loads(proc.stdout.decode("utf-8"))
        self.assertEqual(data["protocolVersion"], 1)
        self.assertEqual(data["workerVersion"], ec.WORKER_VERSION)
        self.assertEqual(len(data["workerSha256"]), 64)
        self.assertEqual(data["limits"]["maxRequestBytes"], 1_048_576)
        self.assertEqual(data["limits"]["maxResponseBytes"], 1_048_576)
        ids = {a["id"] for a in data["adapters"]}
        self.assertEqual(
            ids,
            {
                "atmosphere.isa",
                "root.brent",
                "ode.rk45",
                "materials.beam",
                "thermo.fluid",
                "cad.solid",
                "circuit.ac",
                "catalog.normalize",
                "fea.plate_2d",
            },
        )
        for adapter in data["adapters"]:
            self.assertEqual(len(adapter["adapterDigest"]), 64)
            self.assertTrue(adapter["deterministic"])

    def test_cli_stdin_stdout_roundtrip_default_and_execute_flag(self) -> None:
        payload = json.dumps(
            {
                "protocolVersion": 1,
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 0.0},
            }
        ).encode("utf-8")
        for cli_args in ([], ["--execute"]):
            with self.subTest(args=cli_args):
                proc = _run_cli(cli_args, stdin_bytes=payload)
                self.assertEqual(proc.returncode, 0)
                resp = json.loads(proc.stdout.decode("utf-8"))
                self.assertEqual(resp["status"], "ok")
                self.assertEqual(resp["physicalValidity"], "not-assessed")
                self.assertAlmostEqual(resp["outputs"]["pressure"], 101_325.0, places=6)

    def test_cli_rejects_malformed_and_oversized_payloads(self) -> None:
        # Malformed JSON
        proc = _run_cli(["--execute"], stdin_bytes=b"{not-json")
        self.assertEqual(proc.returncode, 0)
        resp = json.loads(proc.stdout.decode("utf-8"))
        self.assertEqual(resp["status"], "rejected")

        # NaN literal in JSON
        proc_nan = _run_cli(
            ["--execute"],
            stdin_bytes=b'{"adapterId":"atmosphere.isa","adapterVersion":"1.0.0","inputs":{"altitude":NaN}}',
        )
        resp_nan = json.loads(proc_nan.stdout.decode("utf-8"))
        self.assertEqual(resp_nan["status"], "rejected")

        # Oversized request (> 1 MiB)
        oversized = b'{"adapterId":"atmosphere.isa","adapterVersion":"1.0.0","inputs":{"altitude":0},"options":{"pad":"' + (
            b"a" * (ec.MAX_REQUEST_BYTES + 128)
        ) + b'"}}'
        proc_big = _run_cli(["--execute"], stdin_bytes=oversized)
        resp_big = json.loads(proc_big.stdout.decode("utf-8"))
        self.assertEqual(resp_big["status"], "rejected")
        self.assertTrue(any("maximum size" in d for d in resp_big["diagnostics"]))


class AtmosphereIsaTests(unittest.TestCase):
    def test_sea_level_reference(self) -> None:
        resp = ec.execute_request(
            {
                "protocolVersion": 1,
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 0.0},
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        self.assertAlmostEqual(out["temperature"], 288.15, places=6)
        self.assertAlmostEqual(out["pressure"], 101_325.0, places=4)
        self.assertAlmostEqual(out["density"], 1.225, places=5)
        self.assertAlmostEqual(out["speed_of_sound"], 340.294, places=2)
        self.assertAlmostEqual(out["dynamic_viscosity"], 1.78938e-5, places=9)

    def test_tropopause_11km_reference(self) -> None:
        resp = ec.execute_request(
            {
                "protocolVersion": 1,
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 11_000.0},
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        # US Standard Atmosphere 1976 / ICAO Doc 7488 at H = 11 km:
        # T = 216.65 K, P = 22632.06 Pa, rho = 0.363918 kg/m^3, a = 295.070 m/s
        self.assertAlmostEqual(out["temperature"], 216.65, places=6)
        self.assertAlmostEqual(out["pressure"], 22_632.06, delta=0.5)
        self.assertAlmostEqual(out["density"], 0.363918, delta=5e-5)
        self.assertAlmostEqual(out["speed_of_sound"], 295.070, delta=0.05)

    def test_upper_layers_and_delta_t(self) -> None:
        # 20 km (top of isothermal tropopause): T = 216.65 K, P = 5474.89 Pa
        r20 = ec.execute_request(
            {
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 20_000.0},
            }
        )
        self.assertEqual(r20["status"], "ok")
        self.assertAlmostEqual(r20["outputs"]["temperature"], 216.65, places=6)
        self.assertAlmostEqual(r20["outputs"]["pressure"], 5_474.89, delta=0.5)

        # 86 km boundary (valid)
        r86 = ec.execute_request(
            {
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 86_000.0},
            }
        )
        self.assertEqual(r86["status"], "ok")
        self.assertGreater(r86["outputs"]["pressure"], 0.0)
        self.assertGreater(r86["outputs"]["density"], 0.0)

        # ISA + 15 K hot day at sea level: pressure unchanged, density drops by T_isa / (T_isa + 15)
        r_hot = ec.execute_request(
            {
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 0.0, "delta_T": 15.0},
            }
        )
        self.assertEqual(r_hot["status"], "ok")
        self.assertAlmostEqual(r_hot["outputs"]["temperature"], 303.15, places=6)
        self.assertAlmostEqual(r_hot["outputs"]["pressure"], 101_325.0, places=4)
        expected_rho = 1.225 * (288.15 / 303.15)
        self.assertAlmostEqual(r_hot["outputs"]["density"], expected_rho, delta=1e-5)


class RootBrentColebrookTests(unittest.TestCase):
    def test_colebrook_turbulent_residuals_and_reference(self) -> None:
        cases = [
            # (Re, eps/D, approximate Moody reference)
            (1.0e5, 0.0, 0.01799),       # Smooth pipe
            (1.0e6, 0.002, 0.02373),     # Commercial steel rough pipe
            (5.0e4, 0.00015, 0.02124),   # Moderate pipe
        ]
        for re_val, eps_d, ref_f in cases:
            with self.subTest(Re=re_val, eps_d=eps_d):
                resp = ec.execute_request(
                    {
                        "adapterId": "root.brent",
                        "adapterVersion": "1.0.0",
                        "inputs": {
                            "reynolds": re_val,
                            "relative_roughness": eps_d,
                        },
                    }
                )
                self.assertEqual(resp["status"], "ok")
                out = resp["outputs"]
                self.assertEqual(out["converged"], 1.0)
                f = out["friction_factor"]
                # Independent residual check of Colebrook-White equation
                indep_residual = (1.0 / math.sqrt(f)) + 2.0 * math.log10(
                    eps_d / 3.7 + 2.51 / (re_val * math.sqrt(f))
                )
                self.assertLess(abs(out["residual"]), 1e-10)
                self.assertLess(abs(indep_residual), 1e-10)
                self.assertAlmostEqual(f, ref_f, delta=5e-4)

    def test_laminar_branch(self) -> None:
        resp = ec.execute_request(
            {
                "adapterId": "root.brent",
                "adapterVersion": "1.0.0",
                "inputs": {"reynolds": 1000.0, "relative_roughness": 0.001},
            }
        )
        self.assertEqual(resp["status"], "ok")
        self.assertAlmostEqual(resp["outputs"]["friction_factor"], 0.064, places=12)
        self.assertEqual(resp["outputs"]["residual"], 0.0)


class OdeRk45Tests(unittest.TestCase):
    def test_harmonic_oscillator_energy_conservation_and_phase(self) -> None:
        # m = 1, c = 0, k = (2*pi)^2 => exact x(t) = cos(2*pi*t), v(t) = -2*pi*sin(2*pi*t)
        omega = 2.0 * math.pi
        k = omega * omega
        resp = ec.execute_request(
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": 5.0,
                    "y0": [1.0, 0.0],
                    "params": [1.0, 0.0, k, 0.0, 0.0, 0.0],
                    "num_points": 201,
                },
                "options": {
                    "model": "damped_oscillator",
                    "rtol": 1e-9,
                    "atol": 1e-11,
                },
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        self.assertEqual(len(out["t"]), 201)
        self.assertEqual(len(out["y0_series"]), 201)
        self.assertAlmostEqual(out["end"], 1.0, delta=1e-5)
        self.assertAlmostEqual(out["peak"], 1.0, delta=1e-5)
        self.assertAlmostEqual(out["min"], -1.0, delta=1e-5)

        e0 = 0.5 * k * (1.0**2)
        max_rel_energy_err = 0.0
        for x, v in zip(out["y0_series"], out["y1_series"], strict=True):
            energy = 0.5 * k * x * x + 0.5 * 1.0 * v * v
            max_rel_energy_err = max(max_rel_energy_err, abs(energy - e0) / e0)
        self.assertLess(max_rel_energy_err, 1e-6)

    def test_thermal_rc_steady_state(self) -> None:
        # 2-node thermal RC: R1=10, C1=5, R2=20, C2=5, R12=5, Q1=10 W, T_amb=300 K
        # Steady state: R_parallel = 1 / (1/R1 + 1/(R12 + R2)) = 1 / (0.1 + 0.04) = 50/7 K/W
        r_eq = 1.0 / (1.0 / 10.0 + 1.0 / (5.0 + 20.0))
        t1_ss = 300.0 + 10.0 * r_eq
        t2_ss = 300.0 + (t1_ss - 300.0) * (20.0 / (5.0 + 20.0))
        resp = ec.execute_request(
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": 1000.0,
                    "y0": [300.0, 300.0],
                    "params": [10.0, 5.0, 20.0, 5.0, 5.0, 10.0, 300.0, 0.0],
                    "num_points": 51,
                },
                "options": {"model": "thermal_rc"},
            }
        )
        self.assertEqual(resp["status"], "ok")
        y_final = resp["outputs"]["y_final"]
        self.assertAlmostEqual(y_final[0], t1_ss, delta=1e-3)
        self.assertAlmostEqual(y_final[1], t2_ss, delta=1e-3)

    def test_rocket_ascent_tsiolkovsky_vacuum(self) -> None:
        # Zero drag (rho0=0): exact delta_v = (T/m_dot)*ln(m0/mf) - g0*t_burn
        thrust = 30_000.0
        m_dot = 10.0
        m0 = 1500.0
        m_dry = 1000.0
        t_burn = (m0 - m_dry) / m_dot  # 50 s
        g0 = 9.80665
        expected_v = (thrust / m_dot) * math.log(m0 / m_dry) - g0 * t_burn
        resp = ec.execute_request(
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": t_burn,
                    "y0": [0.0, 0.0, m0],
                    "params": [thrust, m_dot, m_dry, 0.0, g0, 0.0, 8500.0],
                    "num_points": 51,
                },
                "options": {"model": "rocket_ascent", "rtol": 1e-9, "atol": 1e-11},
            }
        )
        self.assertEqual(resp["status"], "ok")
        y_final = resp["outputs"]["y_final"]
        self.assertAlmostEqual(y_final[1], expected_v, delta=1e-3)
        self.assertAlmostEqual(y_final[2], m_dry, delta=1e-3)
        self.assertIn("y2_series", resp["outputs"])

    def test_battery_rc_analytical_polarization(self) -> None:
        # Exact V_rc(t) = I*R1*(1 - exp(-t/(R1*C1))), SoC(t) = SoC0 - I*t/Q
        q_cap, r1, c1, i_load = 10_000.0, 0.05, 400.0, 10.0
        t_end = 40.0
        resp = ec.execute_request(
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": t_end,
                    "y0": [1.0, 0.0],
                    "params": [q_cap, r1, c1, i_load],
                    "num_points": 41,
                },
                "options": {"model": "battery_rc"},
            }
        )
        self.assertEqual(resp["status"], "ok")
        expected_soc = 1.0 - (i_load * t_end) / q_cap
        expected_vrc = i_load * r1 * (1.0 - math.exp(-t_end / (r1 * c1)))
        self.assertAlmostEqual(resp["outputs"]["y_final"][0], expected_soc, delta=1e-7)
        self.assertAlmostEqual(resp["outputs"]["y_final"][1], expected_vrc, delta=1e-6)


class MaterialsBeamTests(unittest.TestCase):
    def test_all_six_materials_and_cantilever_mechanics(self) -> None:
        expected_e = {
            "Al-6061-T6": 68.9e9,
            "Al-7075-T6": 71.7e9,
            "Ti-6Al-4V": 113.8e9,
            "CFRP-UD": 135.0e9,
            "4130-Steel": 205.0e9,
            "Cu-C110": 117.0e9,
        }
        for name, mod in expected_e.items():
            with self.subTest(material=name):
                resp = ec.execute_request(
                    {
                        "adapterId": "materials.beam",
                        "adapterVersion": "1.0.0",
                        "inputs": {},
                        "options": {"material": name},
                    }
                )
                self.assertEqual(resp["status"], "ok")
                out = resp["outputs"]
                self.assertAlmostEqual(out["youngs_modulus"], mod, places=1)
                self.assertGreater(out["density"], 0.0)
                self.assertGreater(out["thermal_conductivity"], 0.0)
                self.assertGreater(out["specific_heat"], 0.0)
                self.assertGreater(out["electrical_resistivity"], 0.0)

        # Cantilever beam check: Al-6061-T6, b=0.02 m, h=0.04 m, L=0.5 m, F=500 N
        b, h, length, load = 0.02, 0.04, 0.5, 500.0
        resp = ec.execute_request(
            {
                "adapterId": "materials.beam",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "width": b,
                    "height": h,
                    "length": length,
                    "tip_load": load,
                },
                "options": {"material": "Al-6061-T6"},
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        inertia = (b * h**3) / 12.0
        section_mod = (b * h**2) / 6.0
        self.assertAlmostEqual(out["second_moment"], inertia, places=14)
        self.assertAlmostEqual(
            out["tip_deflection"], (load * length**3) / (3.0 * 68.9e9 * inertia), places=12
        )
        self.assertAlmostEqual(
            out["max_bending_stress"], (load * length) / section_mod, places=4
        )
        self.assertAlmostEqual(
            out["safety_factor"], 276.0e6 / ((load * length) / section_mod), places=6
        )


class ThermoFluidTests(unittest.TestCase):
    def test_air_and_water_at_300k_1atm(self) -> None:
        r_air = ec.execute_request(
            {
                "adapterId": "thermo.fluid",
                "adapterVersion": "1.0.0",
                "inputs": {"temperature": 300.0, "pressure": 101_325.0},
                "options": {"fluid": "Air"},
            }
        )
        self.assertEqual(r_air["status"], "ok")
        out_air = r_air["outputs"]
        self.assertAlmostEqual(out_air["density"], 1.177, delta=0.005)
        self.assertAlmostEqual(out_air["cp"], 1005.0, delta=5.0)
        self.assertAlmostEqual(out_air["viscosity"], 1.846e-5, delta=5e-7)
        self.assertAlmostEqual(out_air["conductivity"], 0.02624, delta=0.001)
        self.assertAlmostEqual(out_air["prandtl"], 0.707, delta=0.02)
        self.assertAlmostEqual(out_air["speed_of_sound"], 347.3, delta=1.5)
        self.assertTrue(any("backend:" in d for d in r_air["diagnostics"]))

        r_water = ec.execute_request(
            {
                "adapterId": "thermo.fluid",
                "adapterVersion": "1.0.0",
                "inputs": {"temperature": 300.0, "pressure": 101_325.0},
                "options": {"fluid": "Water"},
            }
        )
        self.assertEqual(r_water["status"], "ok")
        out_w = r_water["outputs"]
        self.assertAlmostEqual(out_w["density"], 996.6, delta=1.5)
        self.assertAlmostEqual(out_w["cp"], 4181.0, delta=15.0)
        self.assertAlmostEqual(out_w["viscosity"], 8.54e-4, delta=3e-5)
        self.assertAlmostEqual(out_w["conductivity"], 0.610, delta=0.015)
        self.assertAlmostEqual(out_w["prandtl"], 5.85, delta=0.25)
        self.assertAlmostEqual(out_w["speed_of_sound"], 1501.6, delta=5.0)

    def test_nitrogen_r134a_glycol50_and_invalid_fluid(self) -> None:
        for fluid, p_val in (
            ("Nitrogen", 101_325.0),
            ("R134a", 1_000_000.0),
            ("R134a", 101_325.0),
            ("Glycol50", 101_325.0),
        ):
            with self.subTest(fluid=fluid, pressure=p_val):
                resp = ec.execute_request(
                    {
                        "adapterId": "thermo.fluid",
                        "adapterVersion": "1.0.0",
                        "inputs": {"temperature": 300.0, "pressure": p_val},
                        "options": {"fluid": fluid},
                    }
                )
                self.assertEqual(resp["status"], "ok")
                for key in (
                    "density",
                    "cp",
                    "viscosity",
                    "conductivity",
                    "prandtl",
                    "speed_of_sound",
                ):
                    self.assertGreater(resp["outputs"][key], 0.0)

        r_bad = ec.execute_request(
            {
                "adapterId": "thermo.fluid",
                "adapterVersion": "1.0.0",
                "inputs": {"temperature": 300.0, "pressure": 101_325.0},
                "options": {"fluid": "Unobtanium"},
            }
        )
        self.assertEqual(r_bad["status"], "rejected")


class CadSolidTests(unittest.TestCase):
    def test_solid_box_and_hollow_tube_analytical_inertia(self) -> None:
        # Solid box: L=0.5 m, W=0.2 m, H=0.1 m, rho=2700 kg/m^3
        length, width, height, rho = 0.5, 0.2, 0.1, 2700.0
        r_box = ec.execute_request(
            {
                "adapterId": "cad.solid",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "length": length,
                    "width": width,
                    "height": height,
                    "density": rho,
                },
                "options": {"shape": "box"},
            }
        )
        self.assertEqual(r_box["status"], "ok")
        out_b = r_box["outputs"]
        vol = length * width * height
        mass = rho * vol
        self.assertAlmostEqual(out_b["volume"], vol, places=12)
        self.assertAlmostEqual(out_b["mass"], mass, places=10)
        self.assertAlmostEqual(
            out_b["surface_area"],
            2.0 * (length * width + length * height + width * height),
            places=10,
        )
        self.assertAlmostEqual(
            out_b["Ixx"], mass * (width**2 + height**2) / 12.0, places=10
        )
        self.assertAlmostEqual(
            out_b["Iyy"], mass * (length**2 + height**2) / 12.0, places=10
        )
        self.assertAlmostEqual(
            out_b["Izz"], mass * (length**2 + width**2) / 12.0, places=10
        )
        self.assertAlmostEqual(out_b["bbox_volume"], vol, places=12)

        # Hollow tube: L=1.0 m, D_o=width=0.1 m (r_o=0.05), wall=0.01 (r_i=0.04)
        l_t, w_t, wall_t = 1.0, 0.1, 0.01
        r_o, r_i = 0.05, 0.04
        r_tube = ec.execute_request(
            {
                "adapterId": "cad.solid",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "length": l_t,
                    "width": w_t,
                    "height": w_t,
                    "wall": wall_t,
                    "density": rho,
                },
                "options": {"shape": "tube"},
            }
        )
        self.assertEqual(r_tube["status"], "ok")
        out_t = r_tube["outputs"]
        vol_t = math.pi * (r_o**2 - r_i**2) * l_t
        mass_t = rho * vol_t
        self.assertAlmostEqual(out_t["volume"], vol_t, places=12)
        self.assertAlmostEqual(out_t["mass"], mass_t, places=10)
        self.assertAlmostEqual(
            out_t["Ixx"], 0.5 * mass_t * (r_o**2 + r_i**2), places=10
        )
        self.assertAlmostEqual(
            out_t["Iyy"],
            (mass_t / 12.0) * (3.0 * (r_o**2 + r_i**2) + l_t**2),
            places=10,
        )
        self.assertAlmostEqual(out_t["Izz"], out_t["Iyy"], places=10)

    def test_cylinder_ibeam_enclosure_and_bounds(self) -> None:
        for shape in ("cylinder", "i_beam", "enclosure"):
            with self.subTest(shape=shape):
                resp = ec.execute_request(
                    {
                        "adapterId": "cad.solid",
                        "adapterVersion": "1.0.0",
                        "inputs": {
                            "length": 0.4,
                            "width": 0.12,
                            "height": 0.10,
                            "wall": 0.01,
                            "density": 7850.0,
                        },
                        "options": {"shape": shape},
                    }
                )
                self.assertEqual(resp["status"], "ok")
                out = resp["outputs"]
                self.assertGreater(out["volume"], 0.0)
                self.assertLessEqual(out["volume"], out["bbox_volume"] + 1e-12)
                self.assertGreater(out["Ixx"], 0.0)
                self.assertGreater(out["Iyy"], 0.0)
                self.assertGreater(out["Izz"], 0.0)

        # Invalid tube wall >= radius rejected
        r_bad = ec.execute_request(
            {
                "adapterId": "cad.solid",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "length": 0.5,
                    "width": 0.1,
                    "height": 0.1,
                    "wall": 0.06,
                    "density": 2700.0,
                },
                "options": {"shape": "tube"},
            }
        )
        self.assertEqual(r_bad["status"], "rejected")


class CircuitAcTests(unittest.TestCase):
    def test_ccm_buck_ripple_loss_and_efficiency(self) -> None:
        v_in, v_out, i_load = 24.0, 12.0, 5.0
        f_sw, l_ind, c_out = 200_000.0, 22e-6, 100e-6
        r_ds, r_esr = 0.02, 0.015
        resp = ec.execute_request(
            {
                "adapterId": "circuit.ac",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "v_in": v_in,
                    "v_out": v_out,
                    "i_load": i_load,
                    "f_sw": f_sw,
                    "l_ind": l_ind,
                    "c_out": c_out,
                    "r_ds": r_ds,
                    "r_esr": r_esr,
                },
                "options": {"topology": "buck"},
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        d_exp = v_out / v_in
        di_exp = v_out * (1.0 - d_exp) / (l_ind * f_sw)
        dv_exp = di_exp * (r_esr + 1.0 / (8.0 * c_out * f_sw))
        p_cond_exp = (i_load**2 + (di_exp**2) / 12.0) * r_ds
        p_loss_exp = p_cond_exp + ((di_exp**2) / 12.0) * r_esr
        eta_exp = (v_out * i_load) / (v_out * i_load + p_loss_exp)
        self.assertAlmostEqual(out["duty_cycle"], d_exp, places=12)
        self.assertAlmostEqual(out["i_ripple"], di_exp, places=10)
        self.assertAlmostEqual(out["v_ripple"], dv_exp, places=10)
        self.assertAlmostEqual(out["p_cond"], p_cond_exp, places=10)
        self.assertAlmostEqual(out["p_total_loss"], p_loss_exp, places=10)
        self.assertAlmostEqual(out["efficiency"], eta_exp, places=10)
        self.assertGreater(out["z_mag"], 0.0)
        self.assertTrue(-90.0 <= out["z_phase_deg"] <= 90.0)

    def test_rlc_series_resonance_and_invalid_buck(self) -> None:
        l_ind, c_out = 10e-3, 10e-6
        f0 = 1.0 / (2.0 * math.pi * math.sqrt(l_ind * c_out))
        r_ds, r_esr = 60.0, 40.0
        resp = ec.execute_request(
            {
                "adapterId": "circuit.ac",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "v_in": 10.0,
                    "f_sw": f0,
                    "l_ind": l_ind,
                    "c_out": c_out,
                    "r_ds": r_ds,
                    "r_esr": r_esr,
                },
                "options": {"topology": "rlc_series"},
            }
        )
        self.assertEqual(resp["status"], "ok")
        out = resp["outputs"]
        self.assertAlmostEqual(out["z_mag"], 100.0, places=8)
        self.assertAlmostEqual(out["z_phase_deg"], 0.0, places=8)
        self.assertAlmostEqual(out["i_ripple"], 0.1, places=8)
        self.assertAlmostEqual(out["efficiency"], 1.0, places=8)

        # Buck with v_out >= v_in must be rejected
        r_bad = ec.execute_request(
            {
                "adapterId": "circuit.ac",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "v_in": 12.0,
                    "v_out": 24.0,
                    "i_load": 2.0,
                    "f_sw": 100_000.0,
                    "l_ind": 10e-6,
                    "c_out": 47e-6,
                },
                "options": {"topology": "buck"},
            }
        )
        self.assertEqual(r_bad["status"], "rejected")


class CatalogNormalizeTests(unittest.TestCase):
    def test_csv_currency_and_vector_unit_scaling(self) -> None:
        csv_text = "part,cost,mass\nM1,$12.50,200 g\nM2,$18.00,150 g\nM3,$9.50,310 g\nM4,$14.00,180 g\n"
        r_csv = ec.execute_request(
            {
                "adapterId": "catalog.normalize",
                "adapterVersion": "1.0.0",
                "inputs": {},
                "options": {"csv_text": csv_text},
            }
        )
        self.assertEqual(r_csv["status"], "ok")
        out = r_csv["outputs"]
        self.assertEqual(out["row_count"], 4.0)
        self.assertAlmostEqual(out["min_cost"], 9.5, places=10)
        self.assertAlmostEqual(out["max_cost"], 18.0, places=10)
        self.assertAlmostEqual(out["median_cost"], 13.25, places=10)
        self.assertAlmostEqual(out["mean_cost"], 13.5, places=10)
        self.assertAlmostEqual(out["total_cost"], 54.0, places=10)

        # Vector unit conversion: mm -> m
        r_vec = ec.execute_request(
            {
                "adapterId": "catalog.normalize",
                "adapterVersion": "1.0.0",
                "inputs": {"values": [10.0, 25.0, 40.0]},
                "options": {"unit_from": "mm", "unit_to": "m"},
            }
        )
        self.assertEqual(r_vec["status"], "ok")
        self.assertEqual(r_vec["outputs"]["row_count"], 3.0)
        self.assertAlmostEqual(r_vec["outputs"]["min_cost"], 0.01, places=12)
        self.assertAlmostEqual(r_vec["outputs"]["median_cost"], 0.025, places=12)
        self.assertAlmostEqual(r_vec["outputs"]["max_cost"], 0.04, places=12)

        # Missing both csv_text and values rejected
        r_empty = ec.execute_request(
            {
                "adapterId": "catalog.normalize",
                "adapterVersion": "1.0.0",
                "inputs": {},
            }
        )
        self.assertEqual(r_empty["status"], "rejected")


class ValidationAndPluginHookTests(unittest.TestCase):
    def test_rejections(self) -> None:
        # Unknown adapter
        r_unknown = ec.execute_request(
            {
                "adapterId": "evil.eval",
                "adapterVersion": "1.0.0",
                "inputs": {},
            }
        )
        self.assertEqual(r_unknown["status"], "rejected")

        # NaN / Inf / bool inputs
        for bad_val in (float("nan"), float("inf"), float("-inf"), True, "100"):
            resp = ec.execute_request(
                {
                    "adapterId": "atmosphere.isa",
                    "adapterVersion": "1.0.0",
                    "inputs": {"altitude": bad_val},
                }
            )
            self.assertEqual(resp["status"], "rejected")

        # Out-of-range altitude
        r_range = ec.execute_request(
            {
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 120_000.0},
            }
        )
        self.assertEqual(r_range["status"], "rejected")

        # Oversized vector (> 4096)
        r_vec = ec.execute_request(
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": 1.0,
                    "y0": [0.0] * (ec.MAX_VECTOR_LENGTH + 1),
                },
            }
        )
        self.assertEqual(r_vec["status"], "rejected")

        # Extra unallowed request field
        r_extra = ec.execute_request(
            {
                "adapterId": "atmosphere.isa",
                "adapterVersion": "1.0.0",
                "inputs": {"altitude": 0.0},
                "code": "import os",
            }
        )
        self.assertEqual(r_extra["status"], "rejected")

    def test_custom_plugin_registration_hook(self) -> None:
        spec = {
            "id": "custom.thermal_ohm",
            "version": "0.1.0",
            "label": "Custom Local Plugin",
            "inputs": [
                {"name": "power", "unit": "W", "min": 0},
                {"name": "r_th", "unit": "K/W", "min": 0},
            ],
            "outputs": [{"name": "delta_T", "unit": "K"}],
        }
        digest = ec.register_adapter(
            spec,
            lambda inp, _opts: {"delta_T": float(inp["power"]) * float(inp["r_th"])},
            overwrite=True,
        )
        try:
            self.assertEqual(len(digest), 64)
            caps = ec.list_capabilities()
            self.assertTrue(
                any(a["id"] == "custom.thermal_ohm" for a in caps["adapters"])
            )
            resp = ec.execute_request(
                {
                    "adapterId": "custom.thermal_ohm",
                    "adapterVersion": "0.1.0",
                    "inputs": {"power": 25.0, "r_th": 1.4},
                }
            )
            self.assertEqual(resp["status"], "ok")
            self.assertAlmostEqual(resp["outputs"]["delta_T"], 35.0, places=12)
        finally:
            self.assertTrue(ec.unregister_adapter("custom.thermal_ohm", "0.1.0"))


if __name__ == "__main__":
    unittest.main()
