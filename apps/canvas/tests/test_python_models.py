"""Local Python models: folder limits, approval of exact code, and process handling."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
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
