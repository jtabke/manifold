"""HTTP integration tests for local external compute endpoints on server.py."""

from __future__ import annotations

from http.client import HTTPConnection
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import CanvasServer


class ServerExternalComputeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = CanvasServer(("127.0.0.1", 0))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request_raw(
        self,
        method: str,
        path: str,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict]:
        connection = HTTPConnection(*self.server.server_address, timeout=20)
        req_headers = dict(headers or {})
        try:
            connection.request(method, path, body, req_headers)
            response = connection.getresponse()
            raw = response.read()
            return response.status, json.loads(raw.decode("utf-8"))
        finally:
            connection.close()

    def request_json(
        self,
        method: str,
        path: str,
        payload: object | None = None,
        *,
        origin: str | None = None,
        host: str | None = None,
        content_type: str = "application/json",
    ) -> tuple[int, dict]:
        headers: dict[str, str] = {}
        raw: bytes | None = None
        if payload is not None:
            raw = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = content_type
        if origin is not None:
            headers["Origin"] = origin
        if host is not None:
            headers["Host"] = host
        return self.request_raw(method, path, raw, headers)

    # ------------------------------------------------------------------
    # Capabilities discovery & origin security
    # ------------------------------------------------------------------

    def test_capabilities_lists_all_four_adapters(self) -> None:
        port = self.server.server_port
        status, result = self.request_json(
            "GET",
            "/api/external-compute/capabilities",
            origin=f"http://127.0.0.1:{port}",
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["protocolVersion"], 1)
        adapters = result["adapters"]
        self.assertGreaterEqual(len(adapters), 4)
        ids = {adapter["id"] for adapter in adapters}
        self.assertTrue(
            {"atmosphere.isa", "root.brent", "ode.rk45", "materials.beam"}.issubset(ids)
        )
        for adapter in adapters:
            self.assertEqual(len(adapter["adapterDigest"]), 64)
            self.assertIn("inputs", adapter)
            self.assertIn("outputs", adapter)

    def test_capabilities_rejects_foreign_host_and_origin(self) -> None:
        status_origin, _ = self.request_json(
            "GET",
            "/api/external-compute/capabilities",
            origin="https://evil.example",
        )
        self.assertEqual(status_origin, 403)

        status_null_origin, _ = self.request_json(
            "GET",
            "/api/external-compute/capabilities",
            origin="null",
        )
        self.assertEqual(status_null_origin, 403)

        status_host, _ = self.request_json(
            "GET",
            "/api/external-compute/capabilities",
            host="evil.example:58310",
        )
        self.assertEqual(status_host, 403)

    # ------------------------------------------------------------------
    # Execution trust gate, origin checks, and payload validation
    # ------------------------------------------------------------------

    def test_execute_rejects_missing_or_false_allow_execution(self) -> None:
        base = {
            "adapterId": "atmosphere.isa",
            "adapterVersion": "1.0.0",
            "inputs": {"altitude": 0.0},
        }
        with patch("server.subprocess.run") as spawn:
            for variant in (
                base,
                {**base, "allowExecution": False},
                {**base, "allowExecution": 1},
                {**base, "allowExecution": "true"},
                {**base, "allowExecution": None},
            ):
                with self.subTest(allowExecution=variant.get("allowExecution")):
                    status, result = self.request_json(
                        "POST", "/api/external-compute/execute", variant
                    )
                    self.assertEqual(status, 403)
                    self.assertEqual(
                        result["error"],
                        "Explicit human execution approval (allowExecution: true) is required.",
                    )
            spawn.assert_not_called()

    def test_execute_rejects_foreign_origin_and_host_before_running(self) -> None:
        payload = {
            "adapterId": "atmosphere.isa",
            "adapterVersion": "1.0.0",
            "inputs": {"altitude": 0.0},
            "allowExecution": True,
        }
        with patch("server.subprocess.run") as spawn:
            status_origin, _ = self.request_json(
                "POST",
                "/api/external-compute/execute",
                payload,
                origin="https://evil.example",
            )
            self.assertEqual(status_origin, 403)

            status_host, _ = self.request_json(
                "POST",
                "/api/external-compute/execute",
                payload,
                host="evil.example:58310",
            )
            self.assertEqual(status_host, 403)
            spawn.assert_not_called()

    def test_execute_rejects_malformed_non_json_and_oversized_requests(self) -> None:
        # Malformed JSON
        status_bad_json, _ = self.request_raw(
            "POST",
            "/api/external-compute/execute",
            b"{not-valid-json",
            {"Content-Type": "application/json"},
        )
        self.assertEqual(status_bad_json, 400)

        # Non-finite JSON literal
        status_nan, _ = self.request_raw(
            "POST",
            "/api/external-compute/execute",
            b'{"adapterId":"atmosphere.isa","inputs":{"altitude":NaN},"allowExecution":true}',
            {"Content-Type": "application/json"},
        )
        self.assertEqual(status_nan, 400)

        # Non-JSON Content-Type
        status_ct, _ = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "atmosphere.isa",
                "inputs": {"altitude": 0.0},
                "allowExecution": True,
            },
            content_type="text/plain",
        )
        self.assertEqual(status_ct, 400)

        # Empty body (Content-Length: 0)
        status_empty, _ = self.request_raw(
            "POST",
            "/api/external-compute/execute",
            b"",
            {"Content-Type": "application/json", "Content-Length": "0"},
        )
        self.assertEqual(status_empty, 400)

        # Transfer-Encoding header rejected
        status_te, _ = self.request_raw(
            "POST",
            "/api/external-compute/execute",
            b'{"adapterId":"atmosphere.isa","inputs":{"altitude":0},"allowExecution":true}',
            {
                "Content-Type": "application/json",
                "Transfer-Encoding": "chunked",
            },
        )
        self.assertEqual(status_te, 400)

        # Oversized body (> 1 MiB) rejected from Content-Length before reading body
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.putrequest("POST", "/api/external-compute/execute")
            conn.putheader("Content-Type", "application/json")
            conn.putheader("Content-Length", str(1_048_576 + 128))
            conn.endheaders()
            res = conn.getresponse()
            body = json.loads(res.read().decode("utf-8"))
            self.assertEqual(res.status, 400)
            self.assertIn("error", body)
        finally:
            conn.close()

    def test_execute_returns_429_when_concurrency_slots_exhausted(self) -> None:
        acquired = 0
        for _ in range(self.server.external_compute_worker_count):
            self.assertTrue(self.server.external_compute_slots.acquire(blocking=False))
            acquired += 1
        try:
            status, result = self.request_json(
                "POST",
                "/api/external-compute/execute",
                {
                    "adapterId": "atmosphere.isa",
                    "adapterVersion": "1.0.0",
                    "inputs": {"altitude": 0.0},
                    "allowExecution": True,
                },
            )
            self.assertEqual(status, 429)
            self.assertIn("busy", result["error"].lower())
        finally:
            for _ in range(acquired):
                self.server.external_compute_slots.release()

    def test_artifacts_upload_download_and_fea_plate_2d_field_and_vtk(self) -> None:
        payload = b"solid plate\nendsolid plate\n"
        status, meta = self.request_raw(
            "POST",
            "/api/external-compute/artifacts",
            body=payload,
            headers={
                "Content-Type": "text/plain",
                "X-Filename": "../../evil/test_mesh.stl",
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(meta["kind"], "file")
        self.assertEqual(meta["filename"], "test_mesh.stl")
        self.assertEqual(meta["sizeBytes"], len(payload))
        self.assertEqual(len(meta["artifactId"]), 64)

        # Download artifact back verbatim
        conn = HTTPConnection(*self.server.server_address, timeout=10)
        try:
            conn.request("GET", f"/api/external-compute/artifacts/{meta['artifactId']}")
            resp = conn.getresponse()
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.read(), payload)
        finally:
            conn.close()

        # Invalid artifact ID rejected cleanly (no path traversal)
        bad_status, _ = self.request_json("GET", "/api/external-compute/artifacts/not-a-sha")
        self.assertEqual(bad_status, 400)

        # Run fea.plate_2d -> produces scalar t_max, 2D field artifact, and downloadable VTK file
        exec_status, exec_res = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "fea.plate_2d",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "length": 0.1,
                    "width": 0.1,
                    "thickness": 0.005,
                    "power": 50.0,
                    "k": 205.0,
                    "t_edge": 298.15,
                },
                "options": {"nx": 15, "ny": 15},
                "allowExecution": True,
            },
        )
        self.assertEqual(exec_status, 200)
        self.assertEqual(exec_res["status"], "ok")
        outputs = exec_res["outputs"]
        self.assertGreater(outputs["t_max"], 298.15)
        self.assertEqual(outputs["temperature_field"]["kind"], "field")
        self.assertEqual(outputs["temperature_field"]["shape"], [15, 15])
        self.assertAlmostEqual(
            outputs["temperature_field"]["summary"]["max"], outputs["t_max"], places=5
        )
        self.assertEqual(outputs["mesh_vtk"]["kind"], "file")
        self.assertEqual(outputs["mesh_vtk"]["filename"], "plate_2d.vtk")

        # Download generated VTK file from server artifact store
        conn = HTTPConnection(*self.server.server_address, timeout=10)
        try:
            conn.request(
                "GET", f"/api/external-compute/artifacts/{outputs['mesh_vtk']['artifactId']}"
            )
            resp = conn.getresponse()
            self.assertEqual(resp.status, 200)
            vtk_text = resp.read().decode("utf-8")
            self.assertIn("# vtk DataFile Version 3.0", vtk_text)
            self.assertIn("DIMENSIONS 15 15 1", vtk_text)
        finally:
            conn.close()

    def test_async_jobs_and_parallel_sweeps(self) -> None:
        # Approval gate enforced on async jobs
        denied_status, _ = self.request_json(
            "POST",
            "/api/external-compute/jobs",
            {
                "adapterId": "atmosphere.isa",
                "inputs": {"altitude": 1000.0},
                "allowExecution": False,
            },
        )
        self.assertEqual(denied_status, 403)

        # Submit async job and poll to completion
        sub_status, job = self.request_json(
            "POST",
            "/api/external-compute/jobs",
            {
                "adapterId": "atmosphere.isa",
                "inputs": {"altitude": 2000.0},
                "allowExecution": True,
                "timeoutMs": 120_000,
            },
        )
        self.assertEqual(sub_status, 202)
        job_id = job["jobId"]
        final_job = job
        import time as _time

        for _ in range(80):
            _, final_job = self.request_json("GET", f"/api/external-compute/jobs/{job_id}")
            if final_job["status"] in ("completed", "failed", "timeout", "cancelled"):
                break
            _time.sleep(0.05)
        self.assertEqual(final_job["status"], "completed")
        self.assertEqual(final_job["result"]["status"], "ok")
        self.assertAlmostEqual(
            final_job["result"]["outputs"]["temperature"], 275.15, places=1
        )

        # Submit parallel sweep across 6 altitude points (including a duplicate for caching)
        sweep_status, sweep = self.request_json(
            "POST",
            "/api/external-compute/sweeps",
            {
                "adapterId": "atmosphere.isa",
                "points": [
                    {"altitude": 0.0},
                    {"altitude": 1000.0},
                    {"altitude": 2000.0},
                    {"altitude": 5000.0},
                    {"altitude": 10000.0},
                    {"altitude": 2000.0},
                ],
                "allowExecution": True,
            },
        )
        self.assertEqual(sweep_status, 202)
        sweep_id = sweep["sweepId"]
        final_sweep = sweep
        for _ in range(120):
            _, final_sweep = self.request_json(
                "GET", f"/api/external-compute/sweeps/{sweep_id}"
            )
            if final_sweep["status"] in ("completed", "partial", "failed", "cancelled"):
                break
            _time.sleep(0.05)
        self.assertEqual(final_sweep["status"], "completed")
        self.assertEqual(final_sweep["completed"], 6)
        self.assertGreaterEqual(final_sweep["workerPoolSize"], 4)
        temps = [r["result"]["outputs"]["temperature"] for r in final_sweep["results"]]
        self.assertGreater(temps[0], temps[4])
        self.assertAlmostEqual(temps[2], temps[5], places=9)

    def test_execute_returns_504_on_subprocess_timeout(self) -> None:
        with patch(
            "server.subprocess.run",
            side_effect=subprocess.TimeoutExpired(cmd=["python3"], timeout=0.1),
        ):
            status, result = self.request_json(
                "POST",
                "/api/external-compute/execute",
                {
                    "adapterId": "atmosphere.isa",
                    "adapterVersion": "1.0.0",
                    "inputs": {"altitude": 0.0},
                    "allowExecution": True,
                    "timeoutMs": 100,
                },
            )
        self.assertEqual(status, 504)
        self.assertIn("timed out", result["error"].lower())

    # ------------------------------------------------------------------
    # End-to-end execution of all 4 built-in adapters
    # ------------------------------------------------------------------

    def test_execute_atmosphere_isa_sea_level(self) -> None:
        status, result = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "atmosphere.isa",
                "inputs": {"altitude": 0.0},
                "allowExecution": True,
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["protocolVersion"], 1)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["adapterId"], "atmosphere.isa")
        self.assertEqual(result["adapterVersion"], "1.0.0")
        self.assertEqual(result["physicalValidity"], "not-assessed")
        self.assertAlmostEqual(result["outputs"]["pressure"], 101_325.0, places=4)
        self.assertAlmostEqual(result["outputs"]["temperature"], 288.15, places=6)
        self.assertAlmostEqual(result["outputs"]["density"], 1.225, places=5)

    def test_execute_root_brent_colebrook_white(self) -> None:
        status, result = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "root.brent",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "reynolds": 100_000.0,
                    "relative_roughness": 0.001,
                },
                "allowExecution": True,
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["outputs"]["converged"], 1.0)
        self.assertLess(abs(result["outputs"]["residual"]), 1e-10)
        self.assertGreater(result["outputs"]["friction_factor"], 0.020)
        self.assertLess(result["outputs"]["friction_factor"], 0.025)

    def test_execute_ode_rk45_thermal_rc(self) -> None:
        status, result = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "ode.rk45",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "t_start": 0.0,
                    "t_end": 10.0,
                    "y0": [350.0, 300.0],
                    "num_points": 51,
                },
                "options": {"model": "thermal_rc"},
                "allowExecution": True,
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "ok")
        out = result["outputs"]
        self.assertEqual(len(out["t"]), 51)
        self.assertEqual(len(out["y0_series"]), 51)
        self.assertEqual(len(out["y_final"]), 2)
        self.assertAlmostEqual(out["t"][-1], 10.0, places=6)
        self.assertGreater(out["steps"], 0)

    def test_execute_materials_beam_al_6061_t6(self) -> None:
        status, result = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "materials.beam",
                "adapterVersion": "1.0.0",
                "inputs": {
                    "width": 0.02,
                    "height": 0.04,
                    "length": 0.5,
                    "tip_load": 100.0,
                },
                "options": {"material": "Al-6061-T6"},
                "allowExecution": True,
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "ok")
        out = result["outputs"]
        self.assertAlmostEqual(out["youngs_modulus"], 68.9e9, places=1)
        self.assertAlmostEqual(out["yield_strength"], 276.0e6, places=1)
        self.assertAlmostEqual(out["density"], 2700.0, places=4)
        self.assertGreater(out["tip_deflection"], 0.0)
        self.assertGreater(out["safety_factor"], 1.0)

    def test_execute_returns_structured_rejection_for_unknown_adapter(self) -> None:
        status, result = self.request_json(
            "POST",
            "/api/external-compute/execute",
            {
                "adapterId": "unknown.adapter",
                "adapterVersion": "1.0.0",
                "inputs": {},
                "allowExecution": True,
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "rejected")
        self.assertTrue(result["diagnostics"])

    def test_existing_health_endpoint_unchanged(self) -> None:
        status, result = self.request_json("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "ready")


class ServerDslSyncTests(unittest.TestCase):
    def _request_raw(
        self,
        server: CanvasServer,
        method: str,
        path: str,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict]:
        connection = HTTPConnection(*server.server_address, timeout=10)
        req_headers = dict(headers or {})
        try:
            connection.request(method, path, body, req_headers)
            response = connection.getresponse()
            raw = response.read()
            return response.status, json.loads(raw.decode("utf-8"))
        finally:
            connection.close()

    def _request_json(
        self,
        server: CanvasServer,
        method: str,
        path: str,
        payload: object | None = None,
        *,
        origin: str | None = None,
        host: str | None = None,
        content_type: str = "application/json",
    ) -> tuple[int, dict]:
        headers: dict[str, str] = {}
        raw: bytes | None = None
        if payload is not None:
            raw = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = content_type
        if origin is not None:
            headers["Origin"] = origin
        if host is not None:
            headers["Host"] = host
        return self._request_raw(server, method, path, raw, headers)

    def _start_server(self, watch_dsl_path: Path | None = None) -> tuple[CanvasServer, threading.Thread]:
        server = CanvasServer(("127.0.0.1", 0), watch_dsl_path=watch_dsl_path)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        return server, thread

    def _stop_server(self, server: CanvasServer, thread: threading.Thread) -> None:
        server.shutdown()
        server.server_close()
        thread.join()

    def test_disabled_dsl_sync_status_pull_push_and_origin_guard(self) -> None:
        server, thread = self._start_server(watch_dsl_path=None)
        try:
            status, data = self._request_json(server, "GET", "/api/dsl-sync/status")
            self.assertEqual(status, 200)
            self.assertEqual(
                data,
                {
                    "enabled": False,
                    "filename": None,
                    "exists": False,
                    "mtimeMs": None,
                    "sha256": None,
                },
            )

            pull_status, _ = self._request_json(server, "GET", "/api/dsl-sync/pull")
            self.assertEqual(pull_status, 404)

            push_status, _ = self._request_json(
                server,
                "POST",
                "/api/dsl-sync/push",
                {"dsl": 'workspace "Nope"\n'},
            )
            self.assertEqual(push_status, 404)

            # Foreign origin / host rejected with 403 even when disabled
            for method, path, payload in (
                ("GET", "/api/dsl-sync/status", None),
                ("GET", "/api/dsl-sync/pull", None),
                ("POST", "/api/dsl-sync/push", {"dsl": "input x = 1\n"}),
            ):
                s_origin, _ = self._request_json(
                    server, method, path, payload, origin="https://evil.example"
                )
                self.assertEqual(s_origin, 403)
                s_host, _ = self._request_json(
                    server, method, path, payload, host="evil.example:58310"
                )
                self.assertEqual(s_host, 403)
        finally:
            self._stop_server(server, thread)

    def test_enabled_dsl_sync_pull_push_conflict_and_limits(self) -> None:
        with tempfile.TemporaryDirectory(prefix="manifold-dsl-sync-") as tmp:
            watch_file = Path(tmp) / "thermal.msys"
            initial_dsl = 'workspace "Thermal"\ninput p_loss = 60 W\n'
            watch_file.write_text(initial_dsl, encoding="utf-8")
            initial_sha = hashlib.sha256(initial_dsl.encode("utf-8")).hexdigest()

            server, thread = self._start_server(watch_dsl_path=watch_file)
            try:
                port = server.server_port
                local_origin = f"http://127.0.0.1:{port}"

                # Status reflects watched file metadata
                st_code, st_data = self._request_json(
                    server, "GET", "/api/dsl-sync/status", origin=local_origin
                )
                self.assertEqual(st_code, 200)
                self.assertTrue(st_data["enabled"])
                self.assertEqual(st_data["filename"], "thermal.msys")
                self.assertTrue(st_data["exists"])
                self.assertIsInstance(st_data["mtimeMs"], int)
                self.assertEqual(st_data["sha256"], initial_sha)

                # Pull returns UTF-8 text + matching sha256
                pull_code, pull_data = self._request_json(
                    server, "GET", "/api/dsl-sync/pull", origin=local_origin
                )
                self.assertEqual(pull_code, 200)
                self.assertTrue(pull_data["enabled"])
                self.assertEqual(pull_data["filename"], "thermal.msys")
                self.assertEqual(pull_data["sha256"], initial_sha)
                self.assertEqual(pull_data["dsl"], initial_dsl)

                # Foreign origin/host rejected with 403 without writing to disk
                bad_origin_code, _ = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": 'workspace "Hacked"\n', "expectedSha256": initial_sha},
                    origin="https://evil.example",
                )
                self.assertEqual(bad_origin_code, 403)
                bad_host_code, _ = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": 'workspace "Hacked"\n', "expectedSha256": initial_sha},
                    host="evil.example:58310",
                )
                self.assertEqual(bad_host_code, 403)
                self.assertEqual(watch_file.read_text(encoding="utf-8"), initial_dsl)

                # Reject unsupported fields (e.g. arbitrary path injection) & non-JSON
                extra_code, _ = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": initial_dsl, "path": "/etc/passwd"},
                    origin=local_origin,
                )
                self.assertEqual(extra_code, 400)
                bad_ct_code, _ = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": initial_dsl},
                    origin=local_origin,
                    content_type="text/plain",
                )
                self.assertEqual(bad_ct_code, 400)

                # Push with matching expectedSha256 writes atomically and returns new sha256
                updated_dsl = 'workspace "Thermal"\ninput p_loss = 45 W\n'
                expected_new_sha = hashlib.sha256(updated_dsl.encode("utf-8")).hexdigest()
                push_code, push_data = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": updated_dsl, "expectedSha256": initial_sha},
                    origin=local_origin,
                )
                self.assertEqual(push_code, 200)
                self.assertTrue(push_data["written"])
                self.assertEqual(push_data["filename"], "thermal.msys")
                self.assertIsInstance(push_data["mtimeMs"], int)
                self.assertEqual(push_data["sha256"], expected_new_sha)
                self.assertEqual(watch_file.read_text(encoding="utf-8"), updated_dsl)
                # No leftover temporary files
                self.assertEqual([p.name for p in Path(tmp).iterdir()], ["thermal.msys"])

                # Simulate an external IDE/agent edit on disk
                external_dsl = 'workspace "Thermal"\ninput p_loss = 30 W\n'
                watch_file.write_text(external_dsl, encoding="utf-8")
                external_sha = hashlib.sha256(external_dsl.encode("utf-8")).hexdigest()

                # Push with stale expectedSha256 returns 409 Conflict and preserves disk!
                conflict_code, conflict_data = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": 'workspace "Stale"\n', "expectedSha256": expected_new_sha},
                    origin=local_origin,
                )
                self.assertEqual(conflict_code, 409)
                self.assertEqual(
                    conflict_data["error"],
                    "File changed on disk since last sync",
                )
                self.assertEqual(conflict_data["currentSha256"], external_sha)
                self.assertEqual(watch_file.read_text(encoding="utf-8"), external_dsl)

                # Pull returns 413 when watched file exceeds 1 MiB
                watch_file.write_bytes(b"#" * (1_048_576 + 1))
                too_large_code, _ = self._request_json(
                    server, "GET", "/api/dsl-sync/pull", origin=local_origin
                )
                self.assertEqual(too_large_code, 413)
            finally:
                self._stop_server(server, thread)

    def test_enabled_dsl_sync_when_file_initially_missing(self) -> None:
        with tempfile.TemporaryDirectory(prefix="manifold-dsl-missing-") as tmp:
            watch_file = Path(tmp) / "new_design.msys"
            server, thread = self._start_server(watch_dsl_path=watch_file)
            try:
                st_code, st_data = self._request_json(server, "GET", "/api/dsl-sync/status")
                self.assertEqual(st_code, 200)
                self.assertEqual(
                    st_data,
                    {
                        "enabled": True,
                        "filename": "new_design.msys",
                        "exists": False,
                        "mtimeMs": None,
                        "sha256": None,
                    },
                )
                pull_code, _ = self._request_json(server, "GET", "/api/dsl-sync/pull")
                self.assertEqual(pull_code, 404)

                # Stale expectedSha256 when file does not exist -> 409
                conflict_code, conflict_data = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": "input a = 1\n", "expectedSha256": "0" * 64},
                )
                self.assertEqual(conflict_code, 409)
                self.assertIsNone(conflict_data["currentSha256"])

                # Push without expectedSha256 creates the file cleanly
                push_code, push_data = self._request_json(
                    server,
                    "POST",
                    "/api/dsl-sync/push",
                    {"dsl": "input a = 1\n"},
                )
                self.assertEqual(push_code, 200)
                self.assertTrue(push_data["written"])
                self.assertEqual(watch_file.read_text(encoding="utf-8"), "input a = 1\n")
            finally:
                self._stop_server(server, thread)


if __name__ == "__main__":
    unittest.main()
