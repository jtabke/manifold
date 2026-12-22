"""Serve the engineering canvas and its bounded Python plot sampler locally."""

import argparse
import gzip
import json
import math
import mimetypes
import os
import shutil
import signal
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from artifact_sampler import SamplingUnavailable, sample
from assistant_bridge import AssistantBridge, AssistantUnavailable
from artifact_optimizer import BackendUnavailable
from external_compute import (
    MAX_REQUEST_BYTES as EXTERNAL_COMPUTE_MAX_REQUEST_BYTES,
    MAX_RESPONSE_BYTES as EXTERNAL_COMPUTE_MAX_RESPONSE_BYTES,
    PROTOCOL_VERSION as EXTERNAL_COMPUTE_PROTOCOL_VERSION,
    THREAD_ENV as EXTERNAL_COMPUTE_THREAD_ENV,
    list_capabilities as list_external_compute_capabilities,
)
from optimizer_transport import OptimizerHost, OptimizerBusy

ROOT = Path(__file__).parent

mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("application/wasm", ".wasm")

_COMPRESSIBLE_TYPES = (
    "text/",
    "application/javascript",
    "application/json",
    "image/svg+xml",
    "font/ttf",
    "font/otf",
)
_MAX_GZIP_CACHE_ENTRIES = 64
_MAX_GZIP_CACHE_ITEM_BYTES = 4 * 1024 * 1024


def _is_json_content_type(value: str | None) -> bool:
    if not value:
        return False
    return value.split(";", 1)[0].strip().lower() == "application/json"


def _reject_non_finite_json(token: str) -> None:
    raise ValueError(f"Non-finite JSON constant '{token}' is not allowed")


def _resolve_external_adapter_version(adapter_id: object) -> str:
    if not isinstance(adapter_id, str):
        return ""
    caps = list_external_compute_capabilities()
    matches = [adapter["version"] for adapter in caps["adapters"] if adapter["id"] == adapter_id]
    return matches[-1] if matches else ""


def _is_compressible(content_type: str) -> bool:
    media = content_type.split(";", 1)[0].strip().lower()
    return any(media.startswith(prefix) for prefix in _COMPRESSIBLE_TYPES)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _allowed_hosts_and_origins(self) -> tuple[set[str], set[str]]:
        ports = (self.server.server_port, self.server.dev_port)
        hosts = {f"{name}:{port}" for name in ("127.0.0.1", "localhost") for port in ports}
        origins = {f"http://{host}" for host in hosts}
        return hosts, origins

    def send_json(self, data: object, status: int = 200) -> None:
        encoded = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        if status >= 400:
            self.close_connection = True
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(encoded)

    def local_agent_request(self) -> bool:
        origins = self.server.assistant.origins
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if f"http://{host}" in origins and (not origin or origin in origins):
            return True
        self.send_json({"error": "Use the local canvas origin."}, 403)
        return False

    def agent_setup(self) -> None:
        if not self.local_agent_request():
            return
        # PATH discovery is not a health probe. Never start a client or accept
        # executable names or paths from the request.
        path = os.pathsep.join(entry for entry in os.get_exec_path() if os.path.isabs(entry))

        def executable(name):
            found = shutil.which(name, path=path)
            return found if found and os.path.isabs(found) else None

        self.send_json({
            "shell": "powershell" if os.name == "nt" else "posix",
            "agents": {name: executable(name) for name in ("claude", "codex")},
            "mcp": {
                "command": executable("node"),
                "args": [str(ROOT.resolve().parent / "assistant/src/mcp-main.mjs")],
            },
        })

    def assistant_request(self, action: str) -> None:
        if not self.local_agent_request():
            return
        try:
            origin = self.headers.get("Origin")
            bridge = self.server.assistant
            body = None
            if action == "connect":
                length = int(self.headers.get("Content-Length", "0"))
                if (not 0 < length <= 16000
                        or not _is_json_content_type(self.headers.get("Content-Type"))
                        or self.headers.get("Transfer-Encoding")):
                    raise ValueError("Expected a bounded JSON configuration request")
                self.connection.settimeout(5)
                body = json.loads(self.rfile.read(length))
            status, result = bridge.request(action, body, origin)
            self.send_json(result, status)
        except TimeoutError:
            self.send_json({"error": "Assistant request body deadline exceeded."}, 408)
        except (ValueError, TypeError):
            self.send_json({"error": "Choose a provider and model with a valid configuration."}, 400)
        except AssistantUnavailable as error:
            self.send_json({"error": str(error)}, 503)

    def optimizer_request(self, action: str) -> None:
        try:
            host = self.headers.get("Host", "")
            allowed_hosts, origins = self._allowed_hosts_and_origins()
            if (host not in allowed_hosts
                    or (self.headers.get("Origin") and self.headers["Origin"] not in origins)):
                self.send_json({"error": "Use the local canvas origin"}, 403)
                return
            if action == "capability":
                self.send_json({"backend": self.server.optimizer.capability()})
                return
            length = int(self.headers.get("Content-Length", "0"))
            limit = 66000 if action == "optimize" else 128
            if (not 0 < length <= limit
                    or not _is_json_content_type(self.headers.get("Content-Type"))
                    or self.headers.get("Transfer-Encoding")):
                raise ValueError("Expected a bounded JSON request")
            self.connection.settimeout(5)
            body = json.loads(self.rfile.read(length))
            fields = {"token", "request"} if action == "optimize" else {"token"}
            if not isinstance(body, dict) or set(body) != fields:
                raise ValueError("Invalid optimizer transport request")
            if action == "cancel":
                self.server.optimizer.cancel(body["token"])
                self.send_json({"cancelled": True})
            else:
                self.send_json(self.server.optimizer.optimize(body["token"], body["request"]))
        except BackendUnavailable as error:
            self.send_json({"error": str(error)}, 503)
        except OptimizerBusy as error:
            self.send_json({"error": str(error)}, 429)
        except TimeoutError:
            self.send_json({"error": "Numerical request body deadline exceeded"}, 408)
        except (ValueError, TypeError, RecursionError) as error:
            self.send_json({"error": str(error)}, 400)

    def external_compute_request(self, action: str) -> None:
        host = self.headers.get("Host", "")
        allowed_hosts, origins = self._allowed_hosts_and_origins()
        origin = self.headers.get("Origin")
        if host not in allowed_hosts or (origin is not None and origin not in origins):
            self.send_json({"error": "Use the local canvas origin"}, 403)
            return
        if action == "capabilities":
            self.send_json(list_external_compute_capabilities())
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if (not 0 < length <= EXTERNAL_COMPUTE_MAX_REQUEST_BYTES
                    or not _is_json_content_type(self.headers.get("Content-Type"))
                    or self.headers.get("Transfer-Encoding")):
                raise ValueError(
                    f"Expected a bounded JSON request (1..{EXTERNAL_COMPUTE_MAX_REQUEST_BYTES} bytes)"
                )
            self.connection.settimeout(5)
            raw = self.rfile.read(length)
            body = json.loads(raw, parse_constant=_reject_non_finite_json)
            if not isinstance(body, dict):
                raise ValueError("Request payload must be a JSON object")
            allowed_fields = {
                "protocolVersion",
                "adapterId",
                "adapterVersion",
                "inputs",
                "options",
                "allowExecution",
                "timeoutMs",
            }
            extra_fields = sorted(set(body.keys()) - allowed_fields)
            if extra_fields:
                raise ValueError(f"Unsupported request field(s): {', '.join(extra_fields)}")
            if body.get("allowExecution") is not True:
                self.send_json(
                    {
                        "error": "Explicit human execution approval (allowExecution: true) is required."
                    },
                    403,
                )
                return
            timeout_s = 15.0
            if "timeoutMs" in body and body["timeoutMs"] is not None:
                raw_timeout = body["timeoutMs"]
                if (
                    type(raw_timeout) not in (int, float)
                    or not math.isfinite(raw_timeout)
                    or raw_timeout <= 0
                ):
                    raise ValueError("timeoutMs must be a positive finite number")
                timeout_s = min(float(raw_timeout) / 1000.0, 15.0)
            adapter_version = (
                body["adapterVersion"]
                if "adapterVersion" in body and body["adapterVersion"] is not None
                else _resolve_external_adapter_version(body.get("adapterId"))
            )
            worker_payload = {
                "protocolVersion": body.get("protocolVersion", EXTERNAL_COMPUTE_PROTOCOL_VERSION),
                "adapterId": body.get("adapterId"),
                "adapterVersion": adapter_version,
                "inputs": body.get("inputs"),
                "options": {} if body.get("options") is None else body.get("options"),
            }
            stdin_bytes = json.dumps(worker_payload, allow_nan=False).encode("utf-8")
            if len(stdin_bytes) > EXTERNAL_COMPUTE_MAX_REQUEST_BYTES:
                raise ValueError("Encoded compute request exceeds maximum size")
        except TimeoutError:
            self.send_json({"error": "External compute request body deadline exceeded"}, 408)
            return
        except (ValueError, TypeError, RecursionError, UnicodeDecodeError) as error:
            self.send_json({"error": str(error)}, 400)
            return

        if not self.server.external_compute_slots.acquire(blocking=False):
            self.send_json(
                {"error": "External compute workers are busy; retry shortly."}, 429
            )
            return
        try:
            result = subprocess.run(
                [sys.executable, "-I", str(ROOT / "external_compute.py")],
                input=stdin_bytes,
                capture_output=True,
                timeout=min(timeout_s, 15.0),
                env=dict(EXTERNAL_COMPUTE_THREAD_ENV),
                cwd=ROOT,
                check=False,
            )
        except subprocess.TimeoutExpired:
            self.send_json({"error": "External compute worker timed out."}, 504)
            return
        except OSError:
            self.send_json(
                {"error": "External compute worker is unavailable. Retry when ready."},
                503,
            )
            return
        finally:
            self.server.external_compute_slots.release()

        if len(result.stdout) > EXTERNAL_COMPUTE_MAX_RESPONSE_BYTES + 16:
            self.send_json({"error": "External compute response exceeded maximum size."}, 502)
            return
        try:
            data = json.loads(result.stdout.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            self.send_json({"error": "External compute worker returned invalid JSON."}, 502)
            return
        if not isinstance(data, dict):
            self.send_json({"error": "External compute worker returned invalid response."}, 502)
            return
        self.send_json(data, 200)

    def do_POST(self) -> None:
        if self.path == "/api/external-compute/execute":
            self.external_compute_request("execute")
            return
        if self.path in ("/api/optimizer/optimize", "/api/optimizer/cancel"):
            self.optimizer_request(self.path.rsplit("/", 1)[1])
            return
        if self.path == "/api/assistant/connect":
            self.assistant_request("connect")
            return
        if self.path != "/api/artifact-sample":
            self.send_json({"error": "Unknown endpoint"}, 404)
            return
        try:
            host = self.headers.get("Host", "")
            allowed_hosts, origins = self._allowed_hosts_and_origins()
            origin = self.headers.get("Origin")
            if host not in allowed_hosts or (origin and origin not in origins):
                raise ValueError("Use the local workspace origin")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 131072 or self.headers.get("Transfer-Encoding"):
                raise ValueError("Request body must be between 1 and 131072 bytes")
            self.connection.settimeout(5)
            body = json.loads(self.rfile.read(length))
            if not self.server.sampler_slots.acquire(blocking=False):
                self.send_json({"error": "Sampling workers are busy; retry shortly"}, 429)
                return
            try:
                self.send_json(sample(body))
            finally:
                self.server.sampler_slots.release()
        except SamplingUnavailable as error:
            self.send_json({"error": str(error)}, 503)
        except TimeoutError:
            self.send_json({"error": "Sampling request body deadline exceeded"}, 408)
        except (ValueError, TypeError) as error:
            self.send_json({"error": str(error)}, 400)

    def _serve_static(self, requested: str, *, head_only: bool) -> None:
        root = (ROOT / "dist").resolve()
        target = (root / requested.lstrip("/")).resolve()
        if not target.is_relative_to(root):
            self.send_error(403)
            return
        if not target.is_file():
            if requested.startswith("/assets/"):
                self.send_error(404)
                return
            target = root / "index.html"
        if not target.is_file():
            self.send_error(503, "Build the frontend first: npm ci && npm run build")
            return
        stat = target.stat()
        etag = f'W/"{stat.st_size:x}-{stat.st_mtime_ns:x}"'
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        is_hashed_asset = requested.startswith("/assets/") and target != root / "index.html"
        cache_control = (
            "public, max-age=31536000, immutable" if is_hashed_asset else "no-cache"
        )
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        accept_encoding = self.headers.get("Accept-Encoding", "")
        use_gzip = (
            "gzip" in accept_encoding.lower()
            and _is_compressible(content_type)
            and 1024 <= stat.st_size <= _MAX_GZIP_CACHE_ITEM_BYTES
        )
        if use_gzip:
            compressed = self.server.compressed_asset(target, stat.st_mtime_ns, stat.st_size)
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("Content-Length", str(len(compressed)))
            self.end_headers()
            if not head_only:
                self.wfile.write(compressed)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        if _is_compressible(content_type):
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        self.send_header("Content-Length", str(stat.st_size))
        self.end_headers()
        if not head_only:
            with target.open("rb") as stream:
                shutil.copyfileobj(stream, self.wfile)

    def do_HEAD(self) -> None:
        requested = urlparse(self.path).path
        if requested.startswith("/api/"):
            self.send_error(405)
            return
        self._serve_static(requested, head_only=True)

    def do_GET(self) -> None:
        requested = urlparse(self.path).path
        if requested == "/api/external-compute/capabilities":
            self.external_compute_request("capabilities")
            return
        if requested == "/api/optimizer/capability":
            self.optimizer_request("capability")
            return
        if requested == "/api/assistant/configuration":
            self.assistant_request("configuration")
            return
        if requested == "/api/agent-setup":
            self.agent_setup()
            return
        if requested == "/api/health":
            self.send_json({"status": "ready", "evaluator": "bounded Python plot sampler"})
            return
        if requested.startswith("/api/"):
            self.send_json({"error": "Unknown endpoint"}, 404)
            return
        self._serve_static(requested, head_only=False)


class CanvasServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address) -> None:
        if isinstance(
            sys.exc_info()[1],
            (BrokenPipeError, ConnectionResetError, ConnectionAbortedError),
        ):
            return
        super().handle_error(request, client_address)

    def __init__(self, address, handler=Handler, *, dev_port=58311):
        super().__init__(address, handler)
        self.dev_port = dev_port
        self.assistant = AssistantBridge(self.server_port, dev_port=dev_port)
        self.optimizer = OptimizerHost()
        self.sampler_slots = threading.BoundedSemaphore(4)
        self.external_compute_slots = threading.BoundedSemaphore(2)
        self._gzip_lock = threading.Lock()
        self._gzip_cache: dict[tuple[str, int, int], bytes] = {}

    def compressed_asset(self, target: Path, mtime_ns: int, size: int) -> bytes:
        key = (str(target), mtime_ns, size)
        with self._gzip_lock:
            cached = self._gzip_cache.get(key)
            if cached is not None:
                return cached
        compressed = gzip.compress(target.read_bytes(), compresslevel=5)
        with self._gzip_lock:
            if len(self._gzip_cache) >= _MAX_GZIP_CACHE_ENTRIES:
                self._gzip_cache.clear()
            self._gzip_cache[key] = compressed
        return compressed

    def server_close(self):
        optimizer = getattr(self, "optimizer", None)
        if optimizer:
            optimizer.close()
        bridge = getattr(self, "assistant", None)
        if bridge:
            bridge.close()
        super().server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=58310)
    parser.add_argument("--dev-port", type=int, default=58311,
                        help="Exact local Vite port allowed by API origin checks")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535 or not 1 <= args.dev_port <= 65535:
        parser.error("Ports must be within 1..65535 (server port 0 selects an ephemeral port)")
    server = CanvasServer(("127.0.0.1", args.port), dev_port=args.dev_port)
    print(f"Manifold canvas: http://127.0.0.1:{server.server_port}", flush=True)
    def stop(_signal, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
