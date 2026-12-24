"""Serve the engineering canvas and its bounded Python plot sampler locally."""

import argparse
import contextlib
import gzip
import hashlib
import json
import math
import mimetypes
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from artifact_optimizer import BackendUnavailable
from artifact_sampler import SamplingUnavailable, sample
from assistant_bridge import AssistantBridge, AssistantUnavailable
from external_compute import (
    MAX_REQUEST_BYTES as EXTERNAL_COMPUTE_MAX_REQUEST_BYTES,
)
from external_compute import (
    MAX_RESPONSE_BYTES as EXTERNAL_COMPUTE_MAX_RESPONSE_BYTES,
)
from external_compute import (
    PROTOCOL_VERSION as EXTERNAL_COMPUTE_PROTOCOL_VERSION,
)
from external_compute import (
    THREAD_ENV as EXTERNAL_COMPUTE_THREAD_ENV,
)
from external_compute import (
    list_capabilities as list_external_compute_capabilities,
)
from python_models import ModelError, PythonModels
from external_compute_artifacts import (
    MAX_ARTIFACT_BYTES as EXTERNAL_COMPUTE_MAX_ARTIFACT_BYTES,
    is_valid_artifact_id,
)
from external_compute_jobs import (
    ExternalComputeJobManager,
    MAX_ASYNC_TIMEOUT_MS as EXTERNAL_COMPUTE_MAX_ASYNC_TIMEOUT_MS,
    MAX_SWEEP_POINTS as EXTERNAL_COMPUTE_MAX_SWEEP_POINTS,
    resolve_worker_count as resolve_external_compute_workers,
)
from optimizer_transport import OptimizerBusy, OptimizerHost

ROOT = Path(__file__).parent
# A person can stop a run at any time, so a long simulation may finish.
PYTHON_MODEL_TIMEOUT_S = 6 * 3600.0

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
_DSL_SYNC_MAX_READ_BYTES = 1_048_576
_DSL_SYNC_MAX_REQUEST_BYTES = 1_100_000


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
    # Small replies would otherwise wait for the client to acknowledge the headers.
    disable_nagle_algorithm = True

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
            caps = list_external_compute_capabilities()
            caps["limits"] = {
                **caps.get("limits", {}),
                "workerPoolSize": self.server.external_compute_worker_count,
                "maxSyncTimeoutMs": 60_000,
                "maxAsyncTimeoutMs": EXTERNAL_COMPUTE_MAX_ASYNC_TIMEOUT_MS,
                "maxSweepPoints": EXTERNAL_COMPUTE_MAX_SWEEP_POINTS,
                "maxArtifactBytes": EXTERNAL_COMPUTE_MAX_ARTIFACT_BYTES,
                "asyncJobs": True,
                "parallelSweeps": True,
                "artifacts": True,
            }
            self.send_json(caps)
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
                timeout_s = min(float(raw_timeout) / 1000.0, 60.0)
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
            worker_env = {
                **EXTERNAL_COMPUTE_THREAD_ENV,
                "MANIFOLD_EXTERNAL_ARTIFACT_DIR": str(
                    self.server.external_compute_jobs.artifact_store.root
                ),
            }
            result = subprocess.run(
                [sys.executable, "-I", str(ROOT / "external_compute.py")],
                input=stdin_bytes,
                capture_output=True,
                timeout=min(timeout_s, 60.0),
                env=worker_env,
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

    def python_models_request(self, action: str) -> None:
        if not self._require_local_origin():
            return
        if action == "folder":
            try:
                body = self._read_bounded_json_body(8192)
                folder = body.get("folder")
                if set(body) != {"folder"} or not isinstance(folder, str) or not folder.strip():
                    raise ValueError("Enter the folder that holds your Python files.")
                path = Path(folder.strip()).expanduser()
                if not path.is_absolute() or not path.is_dir():
                    raise ValueError(f"{path} is not a folder. Enter its full path.")
                chosen = PythonModels(
                    path,
                    timeout_s=PYTHON_MODEL_TIMEOUT_S,
                    cache_dir=path / ".manifold-cache",
                )
                before, self.server.python_models = self.server.python_models, chosen
                if before:
                    before.close()
                self.send_json(chosen.list())
            except (ValueError, OSError, TimeoutError) as error:
                self.send_json({"error": str(error)}, 400)
            return
        models = self.server.python_models
        if models is None:
            self.send_json({"folder": None, "models": []} if action == "list"
                           else {"error": "Choose a folder for Python models first."},
                           200 if action == "list" else 404)
            return
        try:
            if action == "list":
                self.send_json(models.list())
            elif action in ("save", "source", "edit", "stop", "fit_get", "fit_save"):
                self.send_json(getattr(models, action)(self._read_bounded_json_body(4_194_304)))
            else:
                self.send_json(models.evaluate(self._read_bounded_json_body(4_194_304)))
        except ModelError as error:
            self.send_json({"error": str(error)}, error.status)
        except TimeoutError:
            self.send_json({"error": "Request body deadline exceeded"}, 408)
        except (ValueError, TypeError, RecursionError, OSError) as error:
            self.send_json({"error": str(error)}, 400)

    def _require_local_origin(self) -> bool:
        host = self.headers.get("Host", "")
        allowed_hosts, origins = self._allowed_hosts_and_origins()
        origin = self.headers.get("Origin")
        if host not in allowed_hosts or (origin is not None and origin not in origins):
            self.send_json({"error": "Use the local canvas origin"}, 403)
            return False
        return True

    def _read_bounded_json_body(self, max_bytes: int) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if (
            not 0 < length <= max_bytes
            or not _is_json_content_type(self.headers.get("Content-Type"))
            or self.headers.get("Transfer-Encoding")
        ):
            raise ValueError(
                f"Expected a bounded JSON request (1..{max_bytes} bytes)"
            )
        self.connection.settimeout(5)
        raw = self.rfile.read(length)
        body = json.loads(raw, parse_constant=_reject_non_finite_json)
        if not isinstance(body, dict):
            raise ValueError("Request payload must be a JSON object")
        return body

    def external_compute_job_request(
        self, action: str, target_id: str | None = None
    ) -> None:
        if not self._require_local_origin():
            return
        mgr = self.server.external_compute_jobs
        if action == "status" and target_id is not None:
            job = mgr.get_job(target_id)
            if job is None:
                self.send_json({"error": "Job not found"}, 404)
                return
            self.send_json(job, 200)
            return
        if action == "cancel" and target_id is not None:
            job = mgr.cancel_job(target_id)
            if job is None:
                self.send_json({"error": "Job not found"}, 404)
                return
            self.send_json(job, 200)
            return
        if action == "submit":
            try:
                body = self._read_bounded_json_body(EXTERNAL_COMPUTE_MAX_REQUEST_BYTES)
                allowed_fields = {
                    "protocolVersion",
                    "adapterId",
                    "adapterVersion",
                    "inputs",
                    "options",
                    "allowExecution",
                    "timeoutMs",
                    "bypassCache",
                }
                extra = sorted(set(body.keys()) - allowed_fields)
                if extra:
                    raise ValueError(f"Unsupported request field(s): {', '.join(extra)}")
                if body.get("allowExecution") is not True:
                    self.send_json(
                        {
                            "error": "Explicit human execution approval (allowExecution: true) is required."
                        },
                        403,
                    )
                    return
                adapter_version = (
                    body["adapterVersion"]
                    if "adapterVersion" in body and body["adapterVersion"] is not None
                    else _resolve_external_adapter_version(body.get("adapterId"))
                )
                worker_payload = {
                    "protocolVersion": body.get(
                        "protocolVersion", EXTERNAL_COMPUTE_PROTOCOL_VERSION
                    ),
                    "adapterId": body.get("adapterId"),
                    "adapterVersion": adapter_version,
                    "inputs": body.get("inputs"),
                    "options": {} if body.get("options") is None else body.get("options"),
                }
                job = mgr.submit_job(
                    worker_payload,
                    timeout_ms=body.get("timeoutMs"),
                    bypass_cache=bool(body.get("bypassCache", False)),
                )
                self.send_json(job, 202)
            except TimeoutError:
                self.send_json({"error": "Request body deadline exceeded"}, 408)
            except (ValueError, TypeError, RecursionError, UnicodeDecodeError) as error:
                self.send_json({"error": str(error)}, 400)
            return
        self.send_json({"error": "Unknown job action"}, 404)

    def external_compute_sweep_request(
        self, action: str, target_id: str | None = None
    ) -> None:
        if not self._require_local_origin():
            return
        mgr = self.server.external_compute_jobs
        if action == "status" and target_id is not None:
            sweep = mgr.get_sweep(target_id)
            if sweep is None:
                self.send_json({"error": "Sweep not found"}, 404)
                return
            self.send_json(sweep, 200)
            return
        if action == "cancel" and target_id is not None:
            sweep = mgr.cancel_sweep(target_id)
            if sweep is None:
                self.send_json({"error": "Sweep not found"}, 404)
                return
            self.send_json(sweep, 200)
            return
        if action == "submit":
            try:
                body = self._read_bounded_json_body(EXTERNAL_COMPUTE_MAX_REQUEST_BYTES)
                allowed_fields = {
                    "protocolVersion",
                    "adapterId",
                    "adapterVersion",
                    "points",
                    "options",
                    "allowExecution",
                    "timeoutMs",
                }
                extra = sorted(set(body.keys()) - allowed_fields)
                if extra:
                    raise ValueError(f"Unsupported request field(s): {', '.join(extra)}")
                if body.get("allowExecution") is not True:
                    self.send_json(
                        {
                            "error": "Explicit human execution approval (allowExecution: true) is required."
                        },
                        403,
                    )
                    return
                adapter_id = body.get("adapterId")
                if not isinstance(adapter_id, str) or not adapter_id:
                    raise ValueError("adapterId must be a non-empty string")
                adapter_version = (
                    body["adapterVersion"]
                    if "adapterVersion" in body and body["adapterVersion"] is not None
                    else _resolve_external_adapter_version(adapter_id)
                )
                sweep = mgr.submit_sweep(
                    protocol_version=body.get(
                        "protocolVersion", EXTERNAL_COMPUTE_PROTOCOL_VERSION
                    ),
                    adapter_id=adapter_id,
                    adapter_version=adapter_version,
                    points=body.get("points"),
                    options={} if body.get("options") is None else body.get("options"),
                    timeout_ms=body.get("timeoutMs"),
                )
                self.send_json(sweep, 202)
            except TimeoutError:
                self.send_json({"error": "Request body deadline exceeded"}, 408)
            except (ValueError, TypeError, RecursionError, UnicodeDecodeError) as error:
                self.send_json({"error": str(error)}, 400)
            return
        self.send_json({"error": "Unknown sweep action"}, 404)

    def external_compute_artifact_request(
        self, action: str, artifact_id: str | None = None
    ) -> None:
        if not self._require_local_origin():
            return
        store = self.server.external_compute_jobs.artifact_store
        if action == "upload":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if (
                    not 0 < length <= EXTERNAL_COMPUTE_MAX_ARTIFACT_BYTES
                    or self.headers.get("Transfer-Encoding")
                ):
                    raise ValueError(
                        f"Artifact upload must be between 1 and {EXTERNAL_COMPUTE_MAX_ARTIFACT_BYTES} bytes"
                    )
                self.connection.settimeout(30)
                raw = self.rfile.read(length)
                meta = store.put_bytes(
                    raw,
                    filename=self.headers.get("X-Filename"),
                    media_type=self.headers.get("Content-Type"),
                )
                self.send_json(meta, 201)
            except TimeoutError:
                self.send_json({"error": "Artifact upload deadline exceeded"}, 408)
            except ValueError as error:
                self.send_json({"error": str(error)}, 400)
            return
        if action == "download" and artifact_id is not None:
            if not is_valid_artifact_id(artifact_id):
                self.send_json({"error": "Invalid artifactId"}, 400)
                return
            found = store.get_bytes(artifact_id)
            if found is None:
                self.send_json({"error": "Artifact not found"}, 404)
                return
            raw, meta = found
            self.send_response(200)
            self.send_header("Content-Type", meta.get("mediaType", "application/octet-stream"))
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{meta.get("filename", artifact_id + ".bin")}"',
            )
            self.send_header("ETag", f'"{artifact_id}"')
            self.send_header("Cache-Control", "private, max-age=3600, immutable")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self.send_json({"error": "Unknown artifact action"}, 404)

    def project_request(self) -> None:
        host = self.headers.get("Host", "")
        allowed_hosts, origins = self._allowed_hosts_and_origins()
        origin = self.headers.get("Origin")
        if host not in allowed_hosts or (origin is not None and origin not in origins):
            self.send_json({"error": "Use the local canvas origin"}, 403)
            return
        project_dir: Path | None = self.server.project_dir
        if project_dir is None:
            self.send_json({"enabled": False}, 200)
            return
        dsl_path: Path | None = self.server.watch_dsl_path
        payload: dict[str, object] = {
            "enabled": True,
            "name": project_dir.name,
            "dslFile": dsl_path.name if dsl_path is not None else None,
            "hasDsl": False,
        }
        if dsl_path is not None:
            with self.server._dsl_sync_lock:
                status, state = self._read_watch_dsl_state(dsl_path, include_text=True)
            if status == 200:
                payload["hasDsl"] = True
                payload["dsl"] = state["dsl"]
                payload["sha256"] = state["sha256"]
        answer_path = project_dir / "answer.json"
        if answer_path.is_file() and answer_path.stat().st_size <= 262_144:
            with contextlib.suppress(ValueError, OSError):
                payload["answer"] = json.loads(answer_path.read_text(encoding="utf-8"))
        self.send_json(payload, 200)

    def _read_watch_dsl_state(self, target: Path, *, include_text: bool) -> tuple[int, dict]:
        try:
            st = target.stat()
        except FileNotFoundError:
            if include_text:
                return 404, {"error": "Watched DSL file does not exist on disk."}
            return 200, {
                "enabled": True,
                "filename": target.name,
                "exists": False,
                "mtimeMs": None,
                "sha256": None,
            }
        if not target.is_file():
            return 404, {"error": "Configured watch path is not a regular file."}
        mtime_ms = int(st.st_mtime_ns // 1_000_000)
        if st.st_size > _DSL_SYNC_MAX_READ_BYTES:
            if include_text:
                return 413, {"error": "Watched DSL file exceeds 1 MiB limit."}
            return 200, {
                "enabled": True,
                "filename": target.name,
                "exists": True,
                "mtimeMs": mtime_ms,
                "sha256": None,
            }
        with target.open("rb") as stream:
            raw = stream.read(_DSL_SYNC_MAX_READ_BYTES + 1)
        if len(raw) > _DSL_SYNC_MAX_READ_BYTES:
            if include_text:
                return 413, {"error": "Watched DSL file exceeds 1 MiB limit."}
            return 200, {
                "enabled": True,
                "filename": target.name,
                "exists": True,
                "mtimeMs": mtime_ms,
                "sha256": None,
            }
        digest = hashlib.sha256(raw).hexdigest()
        if not include_text:
            return 200, {
                "enabled": True,
                "filename": target.name,
                "exists": True,
                "mtimeMs": mtime_ms,
                "sha256": digest,
            }
        try:
            dsl_text = raw.decode("utf-8")
        except UnicodeDecodeError:
            return 400, {"error": "Watched DSL file is not valid UTF-8."}
        return 200, {
            "enabled": True,
            "filename": target.name,
            "mtimeMs": mtime_ms,
            "sha256": digest,
            "dsl": dsl_text,
        }

    def _hash_file_streaming(self, target: Path) -> str | None:
        try:
            if not target.is_file():
                return None
            hasher = hashlib.sha256()
            with target.open("rb") as stream:
                while True:
                    chunk = stream.read(65536)
                    if not chunk:
                        break
                    hasher.update(chunk)
            return hasher.hexdigest()
        except FileNotFoundError:
            return None

    def dsl_sync_request(self, action: str) -> None:
        host = self.headers.get("Host", "")
        allowed_hosts, origins = self._allowed_hosts_and_origins()
        origin = self.headers.get("Origin")
        if host not in allowed_hosts or (origin is not None and origin not in origins):
            self.send_json({"error": "Use the local canvas origin"}, 403)
            return
        target: Path | None = self.server.watch_dsl_path
        if action == "status":
            if target is None:
                self.send_json(
                    {
                        "enabled": False,
                        "filename": None,
                        "exists": False,
                        "mtimeMs": None,
                        "sha256": None,
                    },
                    200,
                )
                return
            with self.server._dsl_sync_lock:
                status, payload = self._read_watch_dsl_state(target, include_text=False)
            self.send_json(payload, status)
            return
        if target is None:
            self.send_json({"error": "Live DSL file watch is not enabled."}, 404)
            return
        if action == "pull":
            with self.server._dsl_sync_lock:
                status, payload = self._read_watch_dsl_state(target, include_text=True)
            self.send_json(payload, status)
            return
        # action == "push"
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if (
                not 0 < length <= _DSL_SYNC_MAX_REQUEST_BYTES
                or not _is_json_content_type(self.headers.get("Content-Type"))
                or self.headers.get("Transfer-Encoding")
            ):
                raise ValueError(
                    f"Expected a bounded JSON request (1..{_DSL_SYNC_MAX_REQUEST_BYTES} bytes)"
                )
            self.connection.settimeout(5)
            raw = self.rfile.read(length)
            body = json.loads(raw, parse_constant=_reject_non_finite_json)
            if not isinstance(body, dict):
                raise ValueError("Request payload must be a JSON object")
            extra_fields = sorted(set(body.keys()) - {"dsl", "expectedSha256"})
            if extra_fields:
                raise ValueError(f"Unsupported request field(s): {', '.join(extra_fields)}")
            dsl = body.get("dsl")
            if not isinstance(dsl, str):
                raise ValueError("Field 'dsl' must be a string")
            expected_sha = body.get("expectedSha256")
            if expected_sha is not None and not isinstance(expected_sha, str):
                raise ValueError("Field 'expectedSha256' must be a string")
            encoded = dsl.encode("utf-8")
        except TimeoutError:
            self.send_json({"error": "DSL sync request body deadline exceeded"}, 408)
            return
        except (ValueError, TypeError, RecursionError, UnicodeDecodeError) as error:
            self.send_json({"error": str(error)}, 400)
            return

        if len(encoded) > _DSL_SYNC_MAX_READ_BYTES:
            self.send_json({"error": "DSL payload exceeds 1 MiB limit."}, 413)
            return

        with self.server._dsl_sync_lock:
            current_sha = self._hash_file_streaming(target)
            if expected_sha is not None and current_sha != expected_sha:
                self.send_json(
                    {
                        "error": "File changed on disk since last sync",
                        "currentSha256": current_sha,
                    },
                    409,
                )
                return
            if not target.parent.is_dir():
                self.send_json({"error": "Watched DSL parent directory does not exist."}, 500)
                return
            existing_mode = None
            with contextlib.suppress(FileNotFoundError):
                existing_mode = target.stat().st_mode & 0o777
            tmp_path: str | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode="wb",
                    dir=target.parent,
                    prefix=f".{target.name}.",
                    suffix=".tmp",
                    delete=False,
                ) as tmp_file:
                    tmp_path = tmp_file.name
                    tmp_file.write(encoded)
                    tmp_file.flush()
                    os.fsync(tmp_file.fileno())
                if existing_mode is not None:
                    os.chmod(tmp_path, existing_mode)
                os.replace(tmp_path, target)
                tmp_path = None
                st = target.stat()
            except OSError as error:
                self.send_json({"error": f"Failed to write watched DSL file: {error}"}, 500)
                return
            finally:
                if tmp_path is not None:
                    with contextlib.suppress(OSError):
                        os.unlink(tmp_path)
            new_sha = hashlib.sha256(encoded).hexdigest()
            mtime_ms = int(st.st_mtime_ns // 1_000_000)
        self.send_json(
            {
                "written": True,
                "filename": target.name,
                "mtimeMs": mtime_ms,
                "sha256": new_sha,
            },
            200,
        )

    def do_POST(self) -> None:
        if self.path == "/api/dsl-sync/push":
            self.dsl_sync_request("push")
            return
        if self.path in (
            "/api/python-models/evaluate",
            "/api/python-models/folder",
            "/api/python-models/source",
            "/api/python-models/edit",
            "/api/python-models/stop",
            "/api/python-models/save",
            "/api/python-models/fit-get",
            "/api/python-models/fit-save",
        ):
            self.python_models_request(self.path.rsplit("/", 1)[1].replace("-", "_"))
            return
        if self.path == "/api/external-compute/execute":
            self.external_compute_request("execute")
            return
        if self.path == "/api/external-compute/jobs":
            self.external_compute_job_request("submit")
            return
        if self.path.startswith("/api/external-compute/jobs/") and self.path.endswith(
            "/cancel"
        ):
            job_id = self.path[len("/api/external-compute/jobs/") : -len("/cancel")]
            self.external_compute_job_request("cancel", job_id)
            return
        if self.path == "/api/external-compute/sweeps":
            self.external_compute_sweep_request("submit")
            return
        if self.path.startswith("/api/external-compute/sweeps/") and self.path.endswith(
            "/cancel"
        ):
            sweep_id = self.path[len("/api/external-compute/sweeps/") : -len("/cancel")]
            self.external_compute_sweep_request("cancel", sweep_id)
            return
        if self.path == "/api/external-compute/artifacts":
            self.external_compute_artifact_request("upload")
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
        if requested == "/api/project":
            self.project_request()
            return
        if requested == "/api/dsl-sync/status":
            self.dsl_sync_request("status")
            return
        if requested == "/api/dsl-sync/pull":
            self.dsl_sync_request("pull")
            return
        if requested == "/api/python-models":
            self.python_models_request("list")
            return
        if requested == "/api/external-compute/capabilities":
            self.external_compute_request("capabilities")
            return
        if requested.startswith("/api/external-compute/jobs/"):
            job_id = requested[len("/api/external-compute/jobs/") :]
            self.external_compute_job_request("status", job_id)
            return
        if requested.startswith("/api/external-compute/sweeps/"):
            sweep_id = requested[len("/api/external-compute/sweeps/") :]
            self.external_compute_sweep_request("status", sweep_id)
            return
        if requested.startswith("/api/external-compute/artifacts/"):
            artifact_id = requested[len("/api/external-compute/artifacts/") :]
            self.external_compute_artifact_request("download", artifact_id)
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

    def __init__(
        self,
        address,
        handler=Handler,
        *,
        dev_port=58311,
        watch_dsl_path: Path | None = None,
        external_compute_workers: int | None = None,
        python_models: PythonModels | None = None,
        project_dir: Path | None = None,
    ):
        super().__init__(address, handler)
        self.dev_port = dev_port
        self.project_dir: Path | None = (
            Path(project_dir).resolve() if project_dir is not None else None
        )
        self.watch_dsl_path: Path | None = (
            Path(watch_dsl_path).resolve() if watch_dsl_path is not None else None
        )
        self._dsl_sync_lock = threading.Lock()
        self.python_models = python_models
        self.assistant = AssistantBridge(self.server_port, dev_port=dev_port)
        self.optimizer = OptimizerHost()
        self.sampler_slots = threading.BoundedSemaphore(4)
        self.external_compute_worker_count = resolve_external_compute_workers(
            external_compute_workers
        )
        self.external_compute_slots = threading.BoundedSemaphore(
            self.external_compute_worker_count
        )
        self.external_compute_jobs = ExternalComputeJobManager(
            max_workers=self.external_compute_worker_count,
            thread_env=dict(EXTERNAL_COMPUTE_THREAD_ENV),
            max_request_bytes=EXTERNAL_COMPUTE_MAX_REQUEST_BYTES,
            max_response_bytes=EXTERNAL_COMPUTE_MAX_RESPONSE_BYTES,
        )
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
        # A failed bind closes the server before these exist.
        jobs = getattr(self, "external_compute_jobs", None)
        if jobs:
            with contextlib.suppress(Exception):
                jobs.shutdown()
        models = getattr(self, "python_models", None)
        if models:
            models.close()
        super().server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=58310)
    parser.add_argument("--dev-port", type=int, default=58311,
                        help="Exact local Vite port allowed by API origin checks")
    parser.add_argument(
        "--project",
        type=str,
        default=None,
        help="Git-native Manifold project folder (manifold.msys + Python models; env: MANIFOLD_PROJECT)",
    )
    parser.add_argument(
        "--watch-dsl",
        type=str,
        default=None,
        help="Opt-in local .msys/.dsl file path for live bidirectional canvas sync (env: MANIFOLD_WATCH_DSL)",
    )
    parser.add_argument(
        "--models",
        type=str,
        default=None,
        help="Folder of Python models that the canvas may run after you approve each one (env: MANIFOLD_MODELS)",
    )
    args = parser.parse_args()
    if not 0 <= args.port <= 65535 or not 1 <= args.dev_port <= 65535:
        parser.error("Ports must be within 1..65535 (server port 0 selects an ephemeral port)")
    raw_project = args.project if args.project is not None else os.environ.get("MANIFOLD_PROJECT")
    project_dir = (
        Path(raw_project).expanduser().resolve()
        if raw_project and raw_project.strip()
        else None
    )
    if project_dir is not None and not project_dir.is_dir():
        parser.error(f"--project is not a folder: {project_dir}")
    raw_watch_dsl = args.watch_dsl if args.watch_dsl is not None else os.environ.get("MANIFOLD_WATCH_DSL")
    watch_dsl_path = (
        Path(raw_watch_dsl).expanduser().resolve()
        if raw_watch_dsl and raw_watch_dsl.strip()
        else None
    )
    if watch_dsl_path is None and project_dir is not None:
        preferred = project_dir / "manifold.msys"
        if preferred.is_file():
            watch_dsl_path = preferred
        else:
            candidates = sorted(project_dir.glob("*.msys"))
            watch_dsl_path = candidates[0] if candidates else preferred
    raw_models = args.models if args.models is not None else os.environ.get("MANIFOLD_MODELS")
    models_path = Path(raw_models).expanduser().resolve() if raw_models and raw_models.strip() else None
    if models_path is None and project_dir is not None:
        sub = project_dir / "models"
        models_path = sub if sub.is_dir() else project_dir
    if models_path and not models_path.is_dir():
        parser.error(f"--models is not a folder: {models_path}")
    cache_root = project_dir if project_dir is not None else models_path
    server = CanvasServer(
        ("127.0.0.1", args.port),
        dev_port=args.dev_port,
        watch_dsl_path=watch_dsl_path,
        project_dir=project_dir,
        python_models=(
            PythonModels(
                models_path,
                timeout_s=PYTHON_MODEL_TIMEOUT_S,
                cache_dir=(cache_root / ".manifold-cache") if cache_root else None,
            )
            if models_path
            else None
        ),
    )
    print(f"Manifold canvas: http://127.0.0.1:{server.server_port}", flush=True)
    if server.project_dir is not None:
        print(f"Project folder: {server.project_dir}", flush=True)
    if server.watch_dsl_path is not None:
        print(f"Live DSL watch: {server.watch_dsl_path}", flush=True)
    if server.python_models is not None:
        print(f"Python models: {server.python_models.root}", flush=True)
    def stop(_signal, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
