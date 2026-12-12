"""Exercise the application server without research packages or build artifacts."""

import json
import os
import sys
import threading
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch
from http.client import HTTPConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import CanvasServer


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = CanvasServer(("127.0.0.1", 0))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, method, path, body=None, origin=None, host=None):
        connection = HTTPConnection(*self.server.server_address, timeout=5)
        headers = {"Content-Type": "application/json"}
        if origin:
            headers["Origin"] = origin
        if host:
            headers["Host"] = host
        try:
            connection.request(
                method, path, json.dumps(body) if body is not None else None, headers
            )
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def test_occupied_port_preserves_the_bind_error(self):
        with self.assertRaises(OSError):
            CanvasServer(self.server.server_address)

    def test_health(self):
        status, result = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], "ready")

    def test_bound_plot_sample(self):
        status, result = self.request(
            "POST",
            "/api/artifact-sample",
            {"code": "x = linspace(0, 2, 3)\ny = [v0*a for a in x]", "inputs": {"v0": 3}},
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["points"], [[0, 0], [1, 3], [2, 6]])
        self.assertIn("code_sha256", result)

    def test_sampler_launch_failure_is_recoverable(self):
        body = {
            "code": "x = linspace(0, 2, 3)\ny = [v0*a for a in x]",
            "inputs": {"v0": 3},
        }
        with patch("artifact_sampler.subprocess.run", side_effect=OSError("private path")):
            status, result = self.request("POST", "/api/artifact-sample", body)
        self.assertEqual(status, 503)
        self.assertEqual(result, {"error": "Python sampling is unavailable. Retry when ready."})
        status, result = self.request("POST", "/api/artifact-sample", body)
        self.assertEqual(status, 200)
        self.assertEqual(result["points"], [[0, 0], [1, 3], [2, 6]])

    def test_arbitrary_code_rejected(self):
        status, _ = self.request(
            "POST",
            "/api/artifact-sample",
            {"code": "import os", "inputs": {}},
        )
        self.assertEqual(status, 400)

    def test_cross_origin_rejected(self):
        status, _ = self.request(
            "POST",
            "/api/artifact-sample",
            {},
            origin="https://example.com",
        )
        self.assertEqual(status, 400)

    def test_sampler_rejects_untrusted_host_before_parsing(self):
        status, _ = self.request(
            "POST",
            "/api/artifact-sample",
            {"code": "x = linspace(0, 2, 3)\ny = [v0*a for a in x]", "inputs": {"v0": 3}},
            origin="http://evil.example:58310",
            host="evil.example:58310",
        )
        self.assertEqual(status, 400)

    def test_static_assets_support_gzip_etag_head_and_404_for_missing_assets(self):
        with TemporaryDirectory() as directory:
            dist = Path(directory) / "dist"
            assets = dist / "assets"
            assets.mkdir(parents=True)
            index = dist / "index.html"
            index.write_text("<html><body>hello</body></html>", encoding="utf-8")
            script = assets / "index-abc123.js"
            script.write_text("console.log('manifold');" * 200, encoding="utf-8")
            with patch("server.ROOT", Path(directory)):
                conn = HTTPConnection(*self.server.server_address, timeout=5)
                try:
                    conn.request("GET", "/assets/index-abc123.js", headers={"Accept-Encoding": "gzip"})
                    res = conn.getresponse()
                    raw = res.read()
                    self.assertEqual(res.status, 200)
                    self.assertEqual(res.getheader("Content-Encoding"), "gzip")
                    self.assertIn("immutable", res.getheader("Cache-Control", ""))
                    etag = res.getheader("ETag")
                    self.assertTrue(etag)
                    self.assertLess(len(raw), script.stat().st_size)

                    conn.request("GET", "/assets/index-abc123.js", headers={"If-None-Match": etag})
                    res304 = conn.getresponse()
                    self.assertEqual(res304.status, 304)
                    self.assertEqual(res304.read(), b"")

                    conn.request("HEAD", "/index.html")
                    res_head = conn.getresponse()
                    self.assertEqual(res_head.status, 200)
                    self.assertEqual(res_head.read(), b"")
                    self.assertEqual(res_head.getheader("Cache-Control"), "no-cache")

                    conn.request("GET", "/assets/missing-hash.js")
                    res404 = conn.getresponse()
                    self.assertEqual(res404.status, 404)
                    res404.read()
                finally:
                    conn.close()

    def test_agent_setup_refreshes_only_fixed_path_lookups_without_startup(self):
        with TemporaryDirectory() as directory, patch.dict(os.environ, {"PATH": directory}), \
                patch("subprocess.Popen") as spawn:
            suffix = ".exe" if os.name == "nt" else ""
            node = Path(directory) / f"node{suffix}"
            node.touch(mode=0o755)
            status, result = self.request("GET", "/api/agent-setup?binary=python")
            self.assertEqual(status, 200)
            self.assertEqual(result["agents"], {"claude": None, "codex": None})
            self.assertEqual(result["mcp"]["command"], str(node))
            self.assertEqual(Path(result["mcp"]["args"][0]).name, "mcp-main.mjs")
            self.assertTrue(Path(result["mcp"]["args"][0]).is_file())
            claude = Path(directory) / f"claude{suffix}"
            claude.touch(mode=0o755)
            (Path(directory) / f"codex{suffix}").mkdir()
            status, result = self.request("GET", "/api/agent-setup")
            self.assertEqual(status, 200)
            self.assertEqual(result["agents"], {"claude": str(claude), "codex": None})
            spawn.assert_not_called()

    def test_agent_setup_checks_host_and_origin_before_discovery(self):
        with patch("server.shutil.which") as lookup:
            self.assertEqual(self.request("GET", "/api/agent-setup", origin="https://example.com")[0], 403)
            self.assertEqual(self.request("GET", "/api/agent-setup", host="example.com")[0], 403)
            lookup.assert_not_called()

    def test_assistant_configuration_uses_owned_bridge(self):
        config = {"defaultProvider": "test", "defaultModel": "small", "providers": []}
        with patch.object(self.server.assistant, "request", return_value=(200, config)) as request:
            status, result = self.request("GET", "/api/assistant/configuration")
            self.assertEqual(status, 200)
            self.assertEqual(result, config)
            request.assert_called_once_with("configuration", None, None)

    def test_assistant_connect_does_not_log_or_save_configuration(self):
        body = {"provider": "test", "model": "small", "apiKey": "test-key-not-a-secret"}
        logged = []
        with TemporaryDirectory() as directory, \
                patch.dict(os.environ, {"PI_CODING_AGENT_DIR": directory}), \
                patch("server.Handler.log_message", side_effect=lambda fmt, *a: logged.append(fmt % a)), \
                patch.object(self.server.assistant, "request", return_value=(200, {"url": "ws://127.0.0.1:1/"})) as request:
            status, _ = self.request("POST", "/api/assistant/connect", body)
            self.assertEqual(status, 200)
            request.assert_called_once_with("connect", body, None)
            self.assertFalse(any("test-key-not-a-secret" in line for line in logged))
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_assistant_rejects_cross_origin_before_startup(self):
        with patch.object(self.server.assistant, "request") as request:
            for method, path in (("GET", "/api/assistant/configuration"), ("POST", "/api/assistant/connect")):
                status, _ = self.request(method, path, {}, origin="https://example.com")
                self.assertEqual(status, 403)
            request.assert_not_called()

    def test_missing_node_is_recoverable(self):
        with patch("assistant_bridge.shutil.which", return_value=None):
            status, result = self.request("GET", "/api/assistant/configuration")
            self.assertEqual(status, 503)
            self.assertIn("Node.js", result["error"])
        self.assertEqual(self.request("GET", "/api/health")[0], 200)
        with patch.object(self.server.assistant, "request", return_value=(200, {"providers": []})):
            status, result = self.request("GET", "/api/assistant/configuration")
            self.assertEqual(status, 200)
            self.assertEqual(result, {"providers": []})

    def test_custom_dev_port_preserves_exact_origin_checks(self):
        server = CanvasServer(("127.0.0.1", 0), dev_port=58411)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            self.assertIn("http://127.0.0.1:58411", server.assistant.origins)
            self.assertNotIn("http://127.0.0.1:58311", server.assistant.origins)
            for origin, expected in (("http://127.0.0.1:58411", 200),
                                     ("http://localhost:58411", 200),
                                     ("http://127.0.0.1:58311", 403),
                                     ("https://example.com", 403)):
                connection = HTTPConnection(*server.server_address, timeout=5)
                try:
                    with patch.object(server.assistant, "request", return_value=(200, {})) as request:
                        connection.request("GET", "/api/assistant/configuration", headers={"Origin": origin})
                        response = connection.getresponse()
                        self.assertEqual(response.status, expected)
                        response.read()
                        self.assertEqual(request.called, expected == 200)
                finally:
                    connection.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_unknown_endpoint(self):
        for method in ("GET", "POST"):
            status, _ = self.request(method, "/api/unknown", {})
            self.assertEqual(status, 404)

    def test_static_path_traversal_is_blocked(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            dist = root / "dist"
            dist.mkdir()
            (dist / "index.html").write_text("<html>ok</html>", encoding="utf-8")
            (root / "secret.txt").write_text("top-secret", encoding="utf-8")
            with patch("server.ROOT", root):
                for bad_path in ("/../secret.txt", "/assets/../../secret.txt", "/%2e%2e/secret.txt"):
                    conn = HTTPConnection(*self.server.server_address, timeout=5)
                    try:
                        conn.request("GET", bad_path)
                        res = conn.getresponse()
                        body = res.read().decode("utf-8", errors="replace")
                        self.assertNotIn("top-secret", body)
                        self.assertIn(res.status, (200, 403, 404))
                    finally:
                        conn.close()

    def test_malformed_and_oversized_api_bodies_rejected(self):
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request("POST", "/api/artifact-sample", b"{not-json", {"Content-Type": "application/json"})
            res = conn.getresponse()
            self.assertEqual(res.status, 400)
            res.read()
        finally:
            conn.close()
        conn = HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request("POST", "/api/assistant/connect", b"x" * 17000, {"Content-Type": "application/json"})
            res = conn.getresponse()
            self.assertEqual(res.status, 400)
            res.read()
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
