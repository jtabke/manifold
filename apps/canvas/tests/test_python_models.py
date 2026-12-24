"""Local Python models: folder limits, approval of exact code, and process handling."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))

from python_models import ModelError, PythonModels  # noqa: E402
from server import CanvasServer  # noqa: E402

CALL = {"inputs": {"x": 3}, "factors": {}}


def declaration(file: str = "double.py") -> str:
    return json.dumps({"manifoldModel": 1, "name": "Double", "python": {"file": file}})


class PythonModelTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name) / "models"
        self.root.mkdir()
        (self.root / "double.py").write_text("def evaluate(v):\n    return {'y': 2 * v['x']}\n")
        (self.root / "double.model.json").write_text(declaration())
        self.models = PythonModels(self.root, timeout_s=5)

    def tearDown(self) -> None:
        self.models.close()
        self.folder.cleanup()

    def request(self, **changes: object) -> dict:
        return {
            "model": "double",
            "sha256": self.models.list()["models"][0]["sha256"],
            "calls": [CALL],
            "allowExecution": True,
            **changes,
        }

    def rejects(self, status: int, **changes: object) -> str:
        with self.assertRaises(ModelError) as caught:
            self.models.evaluate(self.request(**changes))
        self.assertEqual(caught.exception.status, status)
        return str(caught.exception)

    def test_runs_only_the_approved_code(self) -> None:
        body = self.request()
        self.assertEqual(self.models.evaluate(body)["results"][0]["outputs"], {"y": 6})
        self.rejects(403, allowExecution=False)
        self.rejects(404, model="other")
        self.rejects(404, model="../double")
        # A changed helper beside the model is changed code too.
        (self.root / "helper.py").write_text("K = 2\n")
        with self.assertRaises(ModelError) as caught:
            self.models.evaluate(body)
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.models.evaluate(self.request())["results"][0]["outputs"], {"y": 6})

    def test_listing_never_runs_code(self) -> None:
        marker = self.root / "ran"
        (self.root / "double.py").write_text(f"open({str(marker)!r}, 'w').close()\n")
        self.models.list()
        self.assertFalse(marker.exists())

    def test_stays_inside_the_folder(self) -> None:
        outside = Path(self.folder.name) / "secret.py"
        outside.write_text("def evaluate(v):\n    return {}\n")
        (self.root / "up.model.json").write_text(declaration("../secret.py"))
        (self.root / "link.py").symlink_to(outside)
        (self.root / "link.model.json").write_text(declaration("link.py"))
        listed = {m["id"]: m for m in self.models.list()["models"]}
        self.assertIn("outside", listed["up"]["error"])
        self.assertIn("outside", listed["link"]["error"])
        self.assertNotIn("error", listed["double"])

    def test_plain_files_describe_themselves(self) -> None:
        marker = self.root / "ran"
        (self.root / "sink.py").write_text(
            f"open({str(marker)!r}, 'w').close()\n"
            "def helper(a, b): return a\n"
            "def _hidden(a=1): return {'x': a}\n"
            "def evaluate(load: 'A' = 65, width: 'mm [40, 140]' = -8e1, *,"
            " flow: 'K / W' = 2, track=None)"
            " -> {'t': '°C <= 95', 'gap': 'mm >= 10 <= 20', 'cost': ''}:\n"
            "    return {'t': load, 'gap': width, 'cost': flow}\n"
            "def other(a=1):\n    'Other one.'\n"
            "    if a: return {'p': a}\n    return dict(q=2)\n",
            encoding="utf-8",
        )
        (self.root / "broken.py").write_text("def evaluate(:\n")
        listed = {m["id"]: m for m in self.models.list()["models"]}
        self.assertFalse(marker.exists())
        self.assertEqual(sorted(listed), ["broken", "double", "sink", "sink:other"])
        self.assertIn("could not be read", listed["broken"]["error"])
        sink = listed["sink"]["declaration"]
        self.assertEqual(
            sink["inputs"],
            {
                "load": {"value": 65, "unit": "A"},
                "width": {"value": -80.0, "unit": "mm", "role": "decision", "range": [40, 140]},
                "flow": {"value": 2, "unit": "K / W"},
            },
        )
        self.assertEqual(
            sink["gates"],
            [
                {"output": "t", "unit": "°C", "max": 95},
                {"output": "gap", "unit": "mm", "min": 10, "max": 20},
            ],
        )
        other = listed["sink:other"]["declaration"]
        self.assertEqual(other["name"], "Other one")
        self.assertEqual(list(other["outputs"]), ["p", "q"])
        reply = self.models.evaluate(
            self.request(
                model="sink",
                sha256=listed["sink"]["sha256"],
                calls=[{"inputs": {"load": 1, "width": 2, "flow": 3}, "factors": {}}],
            )
        )
        self.assertEqual(reply["results"][0]["outputs"], {"t": 1, "gap": 2, "cost": 3})

    def test_saves_dropped_files_without_replacing_code(self) -> None:
        text = "def evaluate(a=1):\n    return {'b': a}\n"
        saved = self.models.save({"name": "new.py", "text": text})["models"]
        self.assertEqual([m["id"] for m in saved], ["new"])
        self.models.save({"name": "new.py", "text": text})
        with self.assertRaises(ModelError) as caught:
            self.models.save({"name": "new.py", "text": text + "#"})
        self.assertEqual(caught.exception.status, 409)
        for name in ("../up.py", "a/b.py", ".x.py", "x.txt", ""):
            with self.assertRaises(ModelError):
                self.models.save({"name": name, "text": text})

    def test_shows_what_is_not_a_number_only_on_request(self) -> None:
        (self.root / "double.py").write_text(
            "class Figure:\n"
            "    def savefig(self, file, **_): file.write(b'png')\n"
            "def evaluate(v):\n"
            "    x = list(range(5000))\n"
            "    return {'y': 1, 'line': x, 'pair': (x[:3], [float('nan'), 1, 2]),\n"
            "        'table': {'part': ['a', 'b'], 'n': [1, 2]}, 'grid': [[1, 2], [3, 4]],\n"
            "        'figure': Figure(), 'bad': {'a': [1], 'b': [1, 2]}}\n"
        )
        plain = self.models.evaluate(self.request())["results"][0]
        self.assertEqual(plain["outputs"], {"y": 1})
        self.assertNotIn("shown", plain)
        show = {**CALL, "show": True}
        shown = self.models.evaluate(self.request(calls=[show]))["results"][0]["shown"]
        self.assertEqual(
            {k: v["kind"] for k, v in shown.items()},
            {
                "line": "columns",
                "pair": "columns",
                "table": "columns",
                "grid": "grid",
                "figure": "image",
                "bad": "error",
            },
        )
        self.assertLessEqual(len(shown["line"]["columns"][0]["values"]), 1000)
        self.assertEqual(shown["pair"]["columns"][1], {"name": "pair", "values": [None, 1, 2]})
        self.assertEqual(shown["figure"]["png"], "cG5n")
        self.rejects(400, calls=[show, show])

    def test_edits_only_the_version_that_was_read(self) -> None:
        source = self.models.source({"model": "double"})
        (file,) = source["files"]
        self.assertEqual(file["name"], "double.py")
        edit = {"model": "double", "sha256": source["sha256"]}
        for text, status in (("def evaluate(:", 400), ("x = 1", 409)):
            with self.assertRaises(ModelError) as caught:
                self.models.edit(
                    {**edit, "text": text, **({"sha256": "old"} if status == 409 else {})}
                )
            self.assertEqual(caught.exception.status, status)
        self.assertEqual((self.root / "double.py").read_text(), file["text"])
        reply = self.models.edit({**edit, "text": file["text"].replace("2 *", "3 *")})
        self.rejects(409, sha256=source["sha256"])
        done = self.models.evaluate(self.request(sha256=reply["sha256"]))
        self.assertEqual(done["results"][0]["outputs"], {"y": 9})
        self.assertEqual([p.name for p in self.root.glob(".*")], [])

    def test_reports_progress_and_stops(self) -> None:
        (self.root / "double.py").write_text(
            "import time\n"
            "def evaluate(x=1, progress=None):\n"
            "    progress(0.25)\n"
            "    time.sleep(30)\n"
            "    return {'y': x}\n"
        )
        self.models.timeout_s = 60
        errors: list[ModelError] = []

        def run() -> None:
            try:
                self.models.evaluate(self.request())
            except ModelError as error:
                errors.append(error)

        thread = threading.Thread(target=run)
        thread.start()
        running: dict = {}
        for _ in range(100):
            running = self.models.list().get("running", {})
            if running:
                break
            time.sleep(0.05)
        self.assertEqual(running["double"]["progress"], 0.25)
        self.assertEqual(self.models.stop({"model": "double"}), {"stopped": True})
        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertEqual(str(errors[0]), "Stopped.")
        self.assertEqual(self.models.stop({"model": "double"}), {"stopped": False})

    def test_failures_are_reported_and_recover(self) -> None:
        good = (self.root / "double.py").read_text()
        (self.root / "double.py").write_text("def evaluate(v):\n    return 1 / 0\n")
        self.assertIn("ZeroDivisionError", self.models.evaluate(self.request())["results"][0]["error"])
        (self.root / "double.py").write_text("raise RuntimeError('no licence')\n")
        self.assertIn("no licence", self.rejects(422))
        (self.root / "double.py").write_text("import os\ndef evaluate(v):\n    os._exit(3)\n")
        self.rejects(502)
        self.models.timeout_s = 1
        (self.root / "double.py").write_text("def evaluate(v):\n    while True: pass\n")
        self.rejects(504)
        (self.root / "double.py").write_text(good)
        self.assertEqual(self.models.evaluate(self.request())["results"][0]["outputs"], {"y": 6})

    def test_data_ports_pass_by_content_handle_between_blocks(self) -> None:
        (self.root / "wave.py").write_text(
            '"""Wave."""\n'
            'def evaluate(peak: "W" = 60, idle: "W" = 10) -> {"avg": "W", "profile": "data"}:\n'
            '    return {"avg": 0.5 * (peak + idle), "profile": {"p": [peak, idle, peak]}}\n'
        )
        (self.root / "sink.py").write_text(
            '"""Sink."""\n'
            'def evaluate(profile: "data" = None, r: "K/W" = 0.5) -> {"t_peak": "°C <= 85"}:\n'
            '    p = max(profile["p"]) if isinstance(profile, dict) else 10.0\n'
            '    return {"t_peak": 25.0 + p * r}\n'
        )
        listed = {m["id"]: m for m in self.models.list()["models"]}
        self.assertEqual(listed["wave"]["declaration"]["dataOutputs"], ["profile"])
        self.assertEqual(listed["sink"]["declaration"]["dataInputs"], ["profile"])

        w_res = self.models.evaluate(
            {
                "model": "wave",
                "sha256": listed["wave"]["sha256"],
                "allowExecution": True,
                "calls": [
                    {
                        "inputs": {"peak": 80, "idle": 10},
                        "factors": {},
                        "dataOutputs": ["profile"],
                    }
                ],
            }
        )["results"][0]
        self.assertEqual(w_res["outputs"]["avg"], 45.0)
        handle = w_res["dataOutputs"]["profile"]
        self.assertRegex(handle, r"^art:[0-9a-f]{16}$")

        s_res = self.models.evaluate(
            {
                "model": "sink",
                "sha256": listed["sink"]["sha256"],
                "allowExecution": True,
                "calls": [
                    {
                        "inputs": {"r": 0.5},
                        "factors": {},
                        "dataInputs": {"profile": handle},
                    }
                ],
            }
        )["results"][0]
        self.assertEqual(s_res["outputs"]["t_peak"], 65.0)

        # Unknown/evicted handles return a clear per-call error instead of crashing.
        missing = self.models.evaluate(
            {
                "model": "sink",
                "sha256": listed["sink"]["sha256"],
                "allowExecution": True,
                "calls": [
                    {
                        "inputs": {"r": 0.5},
                        "factors": {},
                        "dataInputs": {"profile": "art:0000000000000000"},
                    }
                ],
            }
        )["results"][0]
        self.assertIn("not cached", missing["error"])

    def test_validity_regimes_via_helper_and_return_dict(self) -> None:
        (self.root / "regime.py").write_text(
            '"""Regime."""\n'
            'def evaluate(reynolds: "1" = 1500, valid=None) -> {"nu": "1"}:\n'
            '    if valid:\n'
            '        valid("laminar", reynolds < 2300, f"Re={reynolds:g} >= 2300")\n'
            '    return {"nu": 3.66, "_valid": {"positive": reynolds > 0}}\n'
        )
        listed = {m["id"]: m for m in self.models.list()["models"]}
        self.assertEqual(list(listed["regime"]["declaration"]["inputs"]), ["reynolds"])
        ok_res = self.models.evaluate(
            {
                "model": "regime",
                "sha256": listed["regime"]["sha256"],
                "allowExecution": True,
                "calls": [{"inputs": {"reynolds": 1200}, "factors": {}}],
            }
        )["results"][0]
        self.assertEqual(ok_res["outputs"], {"nu": 3.66})
        self.assertTrue(all(r["ok"] for r in ok_res["regimes"]))

        bad_res = self.models.evaluate(
            {
                "model": "regime",
                "sha256": listed["regime"]["sha256"],
                "allowExecution": True,
                "calls": [{"inputs": {"reynolds": 4000}, "factors": {}}],
            }
        )["results"][0]
        self.assertEqual(bad_res["outputs"], {"nu": 3.66})
        breached = [r for r in bad_res["regimes"] if not r["ok"]]
        self.assertEqual(len(breached), 1)
        self.assertEqual(breached[0]["name"], "laminar")
        self.assertIn("4000", breached[0]["detail"])

    def test_disk_cache_persists_runs_artifacts_and_fits_without_bypassing_approval(self) -> None:
        cache_dir = Path(self.folder.name) / ".manifold-cache"
        counter = Path(self.folder.name) / "count.txt"
        (self.root / "cached.py").write_text(
            '"""Cached."""\n'
            "from pathlib import Path\n"
            f"COUNT = Path({str(counter)!r})\n"
            'def evaluate(x: "W" = 10) -> {"y": "W", "trace": "data"}:\n'
            "    n = int(COUNT.read_text()) + 1 if COUNT.exists() else 1\n"
            "    COUNT.write_text(str(n))\n"
            '    return {"y": 3.0 * x, "trace": [x, 2 * x]}\n'
        )
        (self.root / "reader.py").write_text(
            '"""Reader."""\n'
            'def evaluate(trace: "data" = None) -> {"s": "W"}:\n'
            '    return {"s": float(sum(trace or []))}\n'
        )
        first = PythonModels(self.root, timeout_s=5, cache_dir=cache_dir)
        try:
            listed = {m["id"]: m for m in first.list()["models"]}
            sha = listed["cached"]["sha256"]
            req = {
                "model": "cached",
                "sha256": sha,
                "allowExecution": True,
                "calls": [{"inputs": {"x": 5}, "factors": {}, "dataOutputs": ["trace"]}],
            }
            r1 = first.evaluate(req)
            self.assertEqual(r1["results"][0]["outputs"]["y"], 15.0)
            self.assertNotIn("cacheHits", r1)
            self.assertEqual(int(counter.read_text()), 1)
            handle = r1["results"][0]["dataOutputs"]["trace"]

            # Save a fitted surrogate to disk cache.
            self.assertEqual(
                first.fit_save(
                    {
                        "model": "cached",
                        "sha256": sha,
                        "fit": {"ranges": {"x": [1, 20]}, "fixed": {}, "points": []},
                        "runs": [{"inputs": {"x": 5}, "outputs": {"y": 15.0}}],
                    }
                ),
                {"saved": True},
            )
        finally:
            first.close()

        # New process/instance restores run cache, artifact handles and fit from disk.
        second = PythonModels(self.root, timeout_s=5, cache_dir=cache_dir)
        try:
            listed = {m["id"]: m for m in second.list()["models"]}
            sha = listed["cached"]["sha256"]
            # Cache must never bypass human execution approval.
            with self.assertRaises(ModelError) as caught:
                second.evaluate(
                    {
                        "model": "cached",
                        "sha256": sha,
                        "allowExecution": False,
                        "calls": [{"inputs": {"x": 5}, "factors": {}, "dataOutputs": ["trace"]}],
                    }
                )
            self.assertEqual(caught.exception.status, 403)

            r2 = second.evaluate(
                {
                    "model": "cached",
                    "sha256": sha,
                    "allowExecution": True,
                    "calls": [{"inputs": {"x": 5}, "factors": {}, "dataOutputs": ["trace"]}],
                }
            )
            self.assertEqual(r2["cacheHits"], 1)
            self.assertEqual(r2["results"][0]["outputs"]["y"], 15.0)
            self.assertEqual(r2["results"][0]["dataOutputs"]["trace"], handle)
            self.assertEqual(int(counter.read_text()), 1)

            # Downstream resolves the persisted artifact handle from disk.
            down = second.evaluate(
                {
                    "model": "reader",
                    "sha256": listed["reader"]["sha256"],
                    "allowExecution": True,
                    "calls": [{"inputs": {}, "factors": {}, "dataInputs": {"trace": handle}}],
                }
            )
            self.assertEqual(down["results"][0]["outputs"]["s"], 15.0)

            got_fit = second.fit_get({"model": "cached", "sha256": sha})
            self.assertTrue(got_fit["found"])
            self.assertEqual(len(got_fit["runs"]), 1)
            self.assertFalse(second.fit_get({"model": "cached", "sha256": "other"})["found"])

            # Editing the code invalidates the cache digest and reruns.
            (self.root / "cached.py").write_text(
                (self.root / "cached.py").read_text().replace("3.0 * x", "4.0 * x")
            )
            new_sha = {m["id"]: m for m in second.list()["models"]}["cached"]["sha256"]
            self.assertNotEqual(new_sha, sha)
            r3 = second.evaluate(
                {
                    "model": "cached",
                    "sha256": new_sha,
                    "allowExecution": True,
                    "calls": [{"inputs": {"x": 5}, "factors": {}}],
                }
            )
            self.assertNotIn("cacheHits", r3)
            self.assertEqual(r3["results"][0]["outputs"]["y"], 20.0)
            self.assertEqual(int(counter.read_text()), 2)
        finally:
            second.close()

    def test_paired_fast_function_detected_and_runs_with_fidelity_fast(self) -> None:
        (self.root / "hybrid.py").write_text(
            '"""Hybrid."""\n'
            'def evaluate(x: "[1, 10]" = 4) -> {"y": "<= 50"}:\n'
            '    return {"y": x * x + 1.5}\n'
            'def evaluate_fast(x: "[1, 10]" = 4) -> {"y": "<= 50"}:\n'
            '    return {"y": x * x}\n'
        )
        listed = {m["id"]: m for m in self.models.list()["models"]}
        self.assertIn("hybrid", listed)
        self.assertNotIn("hybrid:evaluate_fast", listed)
        self.assertEqual(listed["hybrid"]["declaration"]["python"]["fastFunction"], "evaluate_fast")
        sha = listed["hybrid"]["sha256"]

        full = self.models.evaluate(
            {
                "model": "hybrid",
                "sha256": sha,
                "allowExecution": True,
                "calls": [{"inputs": {"x": 4}, "factors": {}}],
            }
        )["results"][0]
        fast = self.models.evaluate(
            {
                "model": "hybrid",
                "sha256": sha,
                "fidelity": "fast",
                "allowExecution": True,
                "calls": [{"inputs": {"x": 4}, "factors": {}}],
            }
        )["results"][0]
        self.assertEqual(full["outputs"]["y"], 17.5)
        self.assertEqual(fast["outputs"]["y"], 16.0)
        # Models without a fastFunction reject fidelity="fast".
        self.rejects(400, fidelity="fast")

    def test_http_needs_a_folder_and_the_local_origin(self) -> None:
        for models in (None, self.models):
            server = CanvasServer(("127.0.0.1", 0), python_models=models)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def send(
                method: str,
                path: str,
                body: object = None,
                origin: str | None = None,
                port: int = server.server_port,
            ) -> tuple[int, dict]:
                connection = HTTPConnection("127.0.0.1", port, timeout=10)
                headers = {"Content-Type": "application/json"}
                if origin:
                    headers["Origin"] = origin
                connection.request(method, path, json.dumps(body) if body else None, headers)
                response = connection.getresponse()
                result = response.status, json.loads(response.read())
                connection.close()
                return result

            try:
                status, listed = send("GET", "/api/python-models")
                self.assertEqual((status, listed["folder"] is None), (200, models is None))
                evaluate = "/api/python-models/evaluate"
                status, _ = send("POST", evaluate, self.request())
                self.assertEqual(status, 404 if models is None else 200)
                for path, method in ((evaluate, "POST"), ("/api/python-models", "GET")):
                    status, _ = send(method, path, self.request(), "http://elsewhere.test")
                    self.assertEqual(status, 403)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == "__main__":
    unittest.main()
