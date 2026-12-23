"""Python models from one folder the user chose, for blocks on the canvas.

The folder comes only from the server's own command line. A request names a model
declared there (`NAME.model.json`), never a path. It must also carry the digest of
the code the user approved, so changed code does not run until they approve it.

This runs the user's own code with the user's own permissions. It is not a sandbox.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

WORKER = Path(__file__).resolve().parent / "tools" / "model_worker.py"
SUFFIX = ".model.json"
MAX_MODELS = 64
MAX_DECLARATION_BYTES = 262_144
MAX_CODE_BYTES = 16 * 1024 * 1024
MAX_CALLS = 4096
SKIPPED_FOLDERS = {"node_modules", "__pycache__", "venv", "site-packages"}


class ModelError(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


class _Worker:
    """One loaded version of one model."""

    def __init__(self, file: Path, function: str, timeout_s: float) -> None:
        self.process = subprocess.Popen(
            [sys.executable, str(WORKER), str(file), function],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=file.parent,
            text=True,
            encoding="utf-8",
        )
        self.replies: queue.Queue[str | None] = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        hello = self._reply(timeout_s)
        if "error" in hello:
            self.close()
            raise ModelError(f"The model could not be loaded. {hello['error']}", 422)

    def _read(self) -> None:
        assert self.process.stdout
        for line in self.process.stdout:
            self.replies.put(line)
        self.replies.put(None)

    def _reply(self, timeout_s: float) -> dict[str, Any]:
        try:
            line = self.replies.get(timeout=timeout_s)
        except queue.Empty:
            self.close()
            raise ModelError(
                f"The model did not answer within {timeout_s:g} s, so it was stopped.", 504
            ) from None
        if line is None:
            self.close()
            raise ModelError("The model process ended unexpectedly.", 502)
        try:
            return json.loads(line)
        except ValueError:
            self.close()
            raise ModelError("The model process sent an invalid reply.", 502) from None

    @property
    def alive(self) -> bool:
        return self.process.poll() is None

    def evaluate(self, calls: list[Any], timeout_s: float) -> list[Any]:
        assert self.process.stdin
        try:
            self.process.stdin.write(json.dumps({"id": 1, "calls": calls}) + "\n")
            self.process.stdin.flush()
        except OSError:
            self.close()
            raise ModelError("The model process ended unexpectedly.", 502) from None
        return self._reply(timeout_s)["results"]

    def close(self) -> None:
        with contextlib.suppress(OSError):
            self.process.kill()
        with contextlib.suppress(Exception):
            self.process.wait(timeout=5)
        for stream in (self.process.stdin, self.process.stdout):
            with contextlib.suppress(Exception):
                stream.close()


class PythonModels:
    def __init__(self, root: Path, timeout_s: float = 60.0) -> None:
        self.root = root.resolve()
        self.timeout_s = timeout_s
        self._workers: dict[str, tuple[str, _Worker]] = {}
        self._lock = threading.Lock()

    def _inside(self, path: Path) -> Path:
        resolved = path.resolve()
        if not resolved.is_relative_to(self.root):
            raise ModelError("The model file is outside the models folder.")
        return resolved

    def _declarations(self) -> dict[str, Path]:
        found: dict[str, Path] = {}
        for path in sorted(self.root.rglob(f"*{SUFFIX}")):
            relative = path.relative_to(self.root)
            if any(p.startswith(".") or p in SKIPPED_FOLDERS for p in relative.parts[:-1]):
                continue
            found[relative.as_posix()[: -len(SUFFIX)]] = path
            if len(found) == MAX_MODELS:
                break
        return found

    def _describe(self, path: Path) -> tuple[dict[str, Any], Path, str, str]:
        """Declaration, code file, function name and digest of the code."""
        path = self._inside(path)
        if path.stat().st_size > MAX_DECLARATION_BYTES:
            raise ModelError("The model declaration is too large.")
        try:
            declaration = json.loads(path.read_text(encoding="utf-8"))
            python = declaration["python"]
            name, function = python["file"], python.get("function", "evaluate")
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise ModelError(f"The model declaration is not valid: {exc}") from exc
        if not isinstance(name, str) or not name.endswith(".py"):
            raise ModelError("python.file must name a .py file.")
        if not isinstance(function, str) or not function.isidentifier():
            raise ModelError("python.function must be a function name.")
        file = self._inside(path.parent / name)
        if not file.is_file():
            raise ModelError(f"{name} does not exist.")
        return declaration, file, function, self._digest(file, function)

    def _digest(self, file: Path, function: str) -> str:
        """Covers the file and the Python beside it, which it can import.

        `modelDigest` in tools/python-model.mjs must give the same value.
        """
        digest = hashlib.sha256(f"{file.name}\0{function}\0".encode())
        total = 0
        for source in sorted({file, *file.parent.glob("*.py")}):
            if not source.is_file():
                continue
            data = source.read_bytes()
            total += len(data)
            if total > MAX_CODE_BYTES:
                raise ModelError("The code beside this model is too large to track.")
            digest.update(f"{source.name}\0{len(data)}\0".encode() + data)
        return digest.hexdigest()

    def list(self) -> dict[str, Any]:
        models = []
        for model_id, path in self._declarations().items():
            try:
                declaration, file, _, sha256 = self._describe(path)
                models.append(
                    {
                        "id": model_id,
                        "file": file.relative_to(self.root).as_posix(),
                        "sha256": sha256,
                        "declaration": declaration,
                    }
                )
            except (ModelError, OSError) as exc:
                models.append({"id": model_id, "error": str(exc)})
        return {"folder": str(self.root), "models": models}

    def evaluate(self, body: dict[str, Any]) -> dict[str, Any]:
        timeout_ms = body.pop("timeoutMs", None)
        if timeout_ms is not None and (
            type(timeout_ms) not in (int, float) or not 0 < timeout_ms <= self.timeout_s * 1000
        ):
            raise ModelError("timeoutMs is out of range.")
        timeout_s = self.timeout_s if timeout_ms is None else timeout_ms / 1000
        if set(body) != {"model", "sha256", "calls", "allowExecution"}:
            raise ModelError("Expected model, sha256, calls and allowExecution.")
        if body["allowExecution"] is not True:
            raise ModelError("A person must approve running this model.", 403)
        calls = body["calls"]
        if not isinstance(calls, list) or not 1 <= len(calls) <= MAX_CALLS:
            raise ModelError(f"Expected 1 to {MAX_CALLS} calls.")
        for call in calls:
            if not isinstance(call, dict) or set(call) != {"inputs", "factors"}:
                raise ModelError("Each call needs inputs and factors.")
            for values in call.values():
                if not isinstance(values, dict) or any(
                    type(v) not in (int, float) for v in values.values()
                ):
                    raise ModelError("Call values must be numbers.")
        path = self._declarations().get(body["model"]) if isinstance(body["model"], str) else None
        if path is None:
            raise ModelError("This model is not in the models folder.", 404)
        with self._lock:
            _, file, function, sha256 = self._describe(path)
            if body["sha256"] != sha256:
                raise ModelError("The code changed. Review it and run it again.", 409)
            loaded = self._workers.get(body["model"])
            if loaded and (loaded[0] != sha256 or not loaded[1].alive):
                loaded[1].close()
                loaded = None
            if loaded is None:
                worker = _Worker(file, function, self.timeout_s)
                # The code must not have changed between the check and the load.
                if self._digest(file, function) != sha256:
                    worker.close()
                    raise ModelError("The code changed. Review it and run it again.", 409)
                loaded = self._workers[body["model"]] = (sha256, worker)
            started = time.perf_counter()
            results = loaded[1].evaluate(calls, timeout_s)
            elapsed_ms = (time.perf_counter() - started) * 1000
            return {"sha256": sha256, "results": results, "elapsedMs": round(elapsed_ms, 3)}

    def close(self) -> None:
        for _, worker in self._workers.values():
            worker.close()
        self._workers.clear()
