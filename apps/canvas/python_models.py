"""Python models from one folder the user chose, for blocks on the canvas.

The user names the folder on the command line or in the canvas. It holds functions that
describe themselves (see tools/model_inspect.py) or declarations (`NAME.model.json`). A
request names a model found there, never a path. It must also carry the digest of the
code the user approved, so changed code does not run until they approve it.

This runs the user's own code with the user's own permissions. It is not a sandbox.
"""

from __future__ import annotations

from collections import OrderedDict
import contextlib
import hashlib
import importlib.util
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

WORKER = Path(__file__).resolve().parent / "tools" / "model_worker.py"
SUFFIX = ".model.json"
_spec = importlib.util.spec_from_file_location(
    "manifold_model_inspect", WORKER.with_name("model_inspect.py")
)
assert _spec and _spec.loader
_inspect = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_inspect)
FILE_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_-]{0,79}\.py")
MAX_SOURCE_BYTES = 1_048_576
MAX_MODELS = 64
MAX_FILES = 2000
MAX_DECLARATION_BYTES = 262_144
MAX_CODE_BYTES = 16 * 1024 * 1024
MAX_CALLS = 4096
MAX_ARTIFACT_BYTES = 32 * 1024 * 1024
ARTIFACT_HANDLE = re.compile(r"^art:[0-9a-f]{16}$")
SKIPPED_FOLDERS = {"node_modules", "__pycache__", "venv", "site-packages"}


class ModelError(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


class _Worker:
    """One loaded version of one model."""

    def __init__(self, file: Path, function: str, timeout_s: float) -> None:
        self.process = subprocess.Popen(
            [sys.executable, "-B", str(WORKER), str(file), function],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=file.parent,
            text=True,
            encoding="utf-8",
        )
        self.replies: queue.Queue[str | None] = queue.Queue()
        self.progress: float | None = None
        self.stopped = False
        threading.Thread(target=self._read, daemon=True).start()
        hello = self._reply(timeout_s)
        if "error" in hello:
            self.close()
            raise ModelError(f"The model could not be loaded. {hello['error']}", 422)

    def _read(self) -> None:
        assert self.process.stdout
        for line in self.process.stdout:
            if line.startswith('{"progress"'):
                with contextlib.suppress(ValueError):
                    self.progress = json.loads(line)["progress"]
                continue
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
            if self.stopped:
                raise ModelError("Stopped.", 499)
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
        self.progress = None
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
    def __init__(
        self,
        root: Path,
        timeout_s: float = 60.0,
        cache_dir: Path | None = None,
    ) -> None:
        self.root = root.resolve()
        self.timeout_s = timeout_s
        self.cache_dir = cache_dir.resolve() if cache_dir is not None else None
        self._workers: dict[str, tuple[str, _Worker]] = {}
        self._sources: dict[Path, tuple[tuple[int, int], dict[str, Any]]] = {}
        self._lock = threading.Lock()
        self._closed = False
        self._busy: dict[str, threading.Lock] = {}
        self._running: dict[str, dict[str, tuple[float, _Worker]]] = {}
        self._artifacts: OrderedDict[str, tuple[int, Any]] = OrderedDict()
        self._artifact_bytes = 0

    def _cache_file(self, bucket: str, name: str) -> Path | None:
        if self.cache_dir is None:
            return None
        folder = self.cache_dir / bucket
        with contextlib.suppress(OSError):
            folder.mkdir(parents=True, exist_ok=True)
            return folder / name
        return None

    def _write_cache_json(self, bucket: str, name: str, data: Any) -> None:
        target = self._cache_file(bucket, name)
        if target is None:
            return
        try:
            encoded = json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode(
                "utf-8"
            )
            tmp = target.with_name(f".{name}.{os.getpid()}.{threading.get_ident()}.tmp")
            tmp.write_bytes(encoded)
            tmp.replace(target)
        except (OSError, ValueError):
            pass

    def _read_cache_json(self, bucket: str, name: str) -> Any:
        if self.cache_dir is None:
            return None
        target = self.cache_dir / bucket / name
        try:
            if not target.is_file():
                return None
            return json.loads(target.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def _put_artifact(self, payload: Any) -> str:
        raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode(
            "utf-8"
        )
        size = len(raw)
        handle = "art:" + hashlib.sha256(raw).hexdigest()[:16]
        with self._lock:
            if handle in self._artifacts:
                self._artifacts.move_to_end(handle)
                return handle
            while self._artifacts and self._artifact_bytes + size > MAX_ARTIFACT_BYTES:
                _, (old_size, _) = self._artifacts.popitem(last=False)
                self._artifact_bytes -= old_size
            self._artifacts[handle] = (size, payload)
            self._artifact_bytes += size
        self._write_cache_json("artifacts", f"{handle[4:]}.json", payload)
        return handle

    def _get_artifact(self, handle: str) -> tuple[bool, Any]:
        with self._lock:
            entry = self._artifacts.get(handle)
            if entry is not None:
                self._artifacts.move_to_end(handle)
                return True, entry[1]
        disk = self._read_cache_json("artifacts", f"{handle[4:]}.json")
        if disk is not None:
            self._put_artifact(disk)
            return True, disk
        return False, None

    def _run_cache_key(
        self, model: str, sha256: str, fidelity: str, call: dict[str, Any]
    ) -> str | None:
        if call.get("factors"):
            return None
        raw = json.dumps(
            {
                "m": model,
                "s": sha256,
                "f": fidelity,
                "i": call["inputs"],
                "di": call.get("dataInputs") or {},
                "do": call.get("dataOutputs") or [],
                "sh": bool(call.get("show")),
            },
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
        return hashlib.sha256(raw).hexdigest()[:24]

    def fit_get(self, body: dict[str, Any]) -> dict[str, Any]:
        if set(body) != {"model", "sha256"} or not all(isinstance(v, str) for v in body.values()):
            raise ModelError("Expected model and sha256.")
        key = hashlib.sha256(f"{body['model']}\0{body['sha256']}".encode()).hexdigest()[:24]
        saved = self._read_cache_json("fits", f"{key}.json")
        if isinstance(saved, dict) and saved.get("sha256") == body["sha256"]:
            return {"found": True, "fit": saved.get("fit"), "runs": saved.get("runs", [])}
        return {"found": False}

    def fit_save(self, body: dict[str, Any]) -> dict[str, Any]:
        if (
            set(body) != {"model", "sha256", "fit", "runs"}
            or not isinstance(body["model"], str)
            or not isinstance(body["sha256"], str)
            or not isinstance(body["fit"], dict)
            or not isinstance(body["runs"], list)
        ):
            raise ModelError("Expected model, sha256, fit and runs.")
        key = hashlib.sha256(f"{body['model']}\0{body['sha256']}".encode()).hexdigest()[:24]
        self._write_cache_json(
            "fits",
            f"{key}.json",
            {"model": body["model"], "sha256": body["sha256"], "fit": body["fit"], "runs": body["runs"]},
        )
        return {"saved": True}

    def _inside(self, path: Path) -> Path:
        resolved = path.resolve()
        if not resolved.is_relative_to(self.root):
            raise ModelError("The model file is outside the models folder.")
        return resolved

    def _files(self) -> list[Path]:
        found: list[Path] = []
        for folder, folders, names in os.walk(self.root):
            folders[:] = sorted(
                f for f in folders if not f.startswith(".") and f not in SKIPPED_FOLDERS
            )
            found += [
                Path(folder, n)
                for n in sorted(names)
                if n.endswith((SUFFIX, ".py")) and not n.startswith(".")
            ]
            if len(found) > MAX_FILES:
                raise ModelError("This folder holds too many files. Choose a smaller one.")
        return found

    def _declarations(self) -> dict[str, Any]:
        """Model name -> its declaration file, its own description, or an error."""
        files = self._files()
        found: dict[str, Any] = {}
        described: set[Path] = set()
        for path in files:
            if path.name.endswith(SUFFIX):
                found[path.relative_to(self.root).as_posix()[: -len(SUFFIX)]] = path
                with contextlib.suppress(Exception):
                    declared = json.loads(path.read_text(encoding="utf-8"))
                    described.add((path.parent / declared["python"]["file"]).resolve())
        for path in files:
            if path.suffix != ".py" or path.resolve() in described:
                continue
            name = path.relative_to(self.root).as_posix()[: -len(".py")]
            for key, model in self._read(path).items():
                found.setdefault(name if key == "" else f"{name}:{key}", model)
        return dict(list(found.items())[:MAX_MODELS])

    def _read(self, path: Path) -> dict[str, Any]:
        """Models in one file. An unchanged file is not read again."""
        try:
            stat = self._inside(path).stat()
            stamp = (stat.st_mtime_ns, stat.st_size)
            known = self._sources.get(path)
            if known and known[0] == stamp:
                return known[1]
            if stat.st_size > MAX_SOURCE_BYTES:
                return {}
            models = _inspect.read_models(path)
        except (ModelError, OSError):
            return {}
        except (SyntaxError, ValueError, RecursionError) as exc:
            return {"": ModelError(f"{path.name} could not be read: {exc}")}
        # One model, or `evaluate`, goes by the name of its file.
        plain = next(iter(models)) if len(models) == 1 else "evaluate"
        result = {
            "" if name == plain else name: (path, declaration)
            for name, declaration in models.items()
        }
        self._sources[path] = (stamp, result)
        return result

    def _describe(self, source: Any) -> tuple[dict[str, Any], Path, str, str]:
        """Declaration, code file, function name and digest of the code."""
        if isinstance(source, ModelError):
            raise source
        if isinstance(source, tuple):
            path, declaration = source
            function = declaration["python"]["function"]
            file = self._inside(path)
            return declaration, file, function, self._digest(file, function)
        path = source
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
        try:
            declarations = self._declarations()
        except ModelError as exc:
            return {"folder": str(self.root), "models": [], "error": str(exc)}
        for model_id, path in declarations.items():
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
        now = time.perf_counter()
        with self._lock:
            running_snapshot = [
                (model, list(by_fidelity.values()))
                for model, by_fidelity in self._running.items()
            ]
        # Short runs are over before anyone could read about them.
        running: dict[str, dict[str, Any]] = {}
        for model, entries in running_snapshot:
            visible = [(started, worker) for started, worker in entries if now - started > 1]
            if not visible:
                continue
            started, worker = min(visible, key=lambda item: item[0])
            info: dict[str, Any] = {"seconds": int(now - started)}
            if worker.progress is not None:
                info["progress"] = worker.progress
            running[model] = info
        return {
            "folder": str(self.root),
            "models": models,
            **({"running": running} if running else {}),
        }

    def stop(self, body: dict[str, Any]) -> dict[str, Any]:
        """End a run. The next one starts the model again."""
        model = body.get("model")
        with self._lock:
            workers = (
                [worker for _, worker in self._running.get(model, {}).values()]
                if isinstance(model, str)
                else []
            )
        for worker in workers:
            worker.stopped = True
            with contextlib.suppress(OSError):
                worker.process.kill()
        return {"stopped": bool(workers)}

    def source(self, body: dict[str, Any]) -> dict[str, Any]:
        """The code that one approval covers, main file first."""
        path = self._declarations().get(body.get("model", ""))
        if path is None:
            raise ModelError("This model is not in the models folder.", 404)
        _, file, function, sha256 = self._describe(path)
        beside = [p for p in sorted(file.parent.glob("*.py")) if p.is_file() and p != file]
        files, total = [], 0
        for source in [file, *beside]:
            data = source.read_bytes()
            total += len(data)
            if total > MAX_SOURCE_BYTES:
                break
            files.append({"name": source.name, "text": data.decode("utf-8", "replace")})
        return {
            "sha256": sha256,
            "function": function,
            "files": files,
            "omitted": len(beside) + 1 - len(files),
        }

    def edit(self, body: dict[str, Any]) -> dict[str, Any]:
        """Replace the model's own file, if it is still the version that was edited."""
        if set(body) != {"model", "sha256", "text"} or not isinstance(body["text"], str):
            raise ModelError("Expected model, sha256 and text.")
        if len(body["text"].encode()) > MAX_SOURCE_BYTES:
            raise ModelError("The file is too large.")
        path = self._declarations().get(body["model"]) if isinstance(body["model"], str) else None
        if path is None:
            raise ModelError("This model is not in the models folder.", 404)
        _, file, function, sha256 = self._describe(path)
        if sha256 != body["sha256"]:
            raise ModelError("The file changed since you opened it. Open it again.", 409)
        try:
            compile(body["text"], file.name, "exec", dont_inherit=True)
        except (SyntaxError, ValueError) as exc:
            raise ModelError(f"Not saved. {exc}") from exc
        draft = file.with_name(f".{file.name}.saving")
        draft.write_text(body["text"], encoding="utf-8")
        draft.chmod(file.stat().st_mode & 0o777)
        draft.replace(file)
        self._sources.pop(file, None)
        return {"sha256": self._digest(file, function)}

    def evaluate(self, body: dict[str, Any]) -> dict[str, Any]:
        timeout_ms = body.pop("timeoutMs", None)
        fidelity = body.pop("fidelity", "full")
        if fidelity not in ("full", "fast"):
            raise ModelError("fidelity must be 'full' or 'fast'.")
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
        allowed_call_keys = {"inputs", "factors", "show", "dataInputs", "dataOutputs"}
        prepared_calls: list[tuple[int, dict[str, Any], str | None]] = []
        missing_errors: dict[int, str] = {}
        cached_results: dict[int, Any] = {}
        for idx, call in enumerate(calls):
            if (
                not isinstance(call, dict)
                or not {"inputs", "factors"} <= set(call) <= allowed_call_keys
                or call.get("show", True) is not True
            ):
                raise ModelError("Each call needs inputs and factors.")
            if "show" in call and len(calls) > 1:
                raise ModelError("Show one call at a time.")
            for values in (call["inputs"], call["factors"]):
                if not isinstance(values, dict) or any(
                    type(v) not in (int, float) for v in values.values()
                ):
                    raise ModelError("Call values must be numbers.")
            if "dataOutputs" in call:
                outs = call["dataOutputs"]
                if not isinstance(outs, list) or any(
                    not isinstance(k, str) or not k.isidentifier() for k in outs
                ):
                    raise ModelError("dataOutputs must be a list of port names.")
            if "dataInputs" in call:
                d_in = call["dataInputs"]
                if not isinstance(d_in, dict):
                    raise ModelError("dataInputs must be an object.")
                for port in d_in:
                    if not isinstance(port, str) or not port.isidentifier():
                        raise ModelError("dataInputs keys must be port names.")
        path = self._declarations().get(body["model"]) if isinstance(body["model"], str) else None
        if path is None:
            raise ModelError("This model is not in the models folder.", 404)
        worker_key = f"{body['model']}:{fidelity}"
        with self._lock:
            busy = self._busy.setdefault(worker_key, threading.Lock())
        # One model answers one request at a time; others do not wait for it.
        with busy:
            declaration, file, base_function, sha256 = self._describe(path)
            if body["sha256"] != sha256:
                raise ModelError("The code changed. Review it and run it again.", 409)
            function = base_function
            if fidelity == "fast":
                fast_fn = declaration.get("python", {}).get("fastFunction")
                if not isinstance(fast_fn, str) or not fast_fn.isidentifier():
                    raise ModelError("This model does not define a fast paired function.", 400)
                function = fast_fn
            cache_hits = 0
            cached_model_ms = 0.0
            for idx, call in enumerate(calls):
                cache_key = (
                    self._run_cache_key(body["model"], sha256, fidelity, call)
                    if self.cache_dir is not None
                    else None
                )
                if cache_key is not None:
                    hit = self._read_cache_json("runs", f"{cache_key}.json")
                    cached_item = (
                        hit.get("result")
                        if isinstance(hit, dict) and isinstance(hit.get("result"), dict)
                        else hit
                    )
                    if isinstance(cached_item, dict) and "outputs" in cached_item:
                        # Ensure any referenced dataOutputs artifacts are still present on disk.
                        handles = cached_item.get("dataOutputs") or {}
                        if all(self._get_artifact(h)[0] for h in handles.values()):
                            cached_results[idx] = cached_item
                            cache_hits += 1
                            if isinstance(hit, dict) and isinstance(hit.get("runMs"), (int, float)):
                                cached_model_ms += float(hit["runMs"])
                            continue
                resolved_data: dict[str, Any] = {}
                if "dataInputs" in call:
                    for port, value in call["dataInputs"].items():
                        if isinstance(value, str) and ARTIFACT_HANDLE.fullmatch(value):
                            ok, payload = self._get_artifact(value)
                            if not ok:
                                missing_errors[idx] = (
                                    f"Upstream data for '{port}' is not cached; rerun the upstream block."
                                )
                                break
                            resolved_data[port] = payload
                        else:
                            resolved_data[port] = value
                if idx not in missing_errors:
                    wire_call = {
                        "inputs": call["inputs"],
                        "factors": call["factors"],
                        **({"show": True} if call.get("show") else {}),
                        **({"dataInputs": resolved_data} if resolved_data else {}),
                        **({"dataOutputs": call["dataOutputs"]} if call.get("dataOutputs") else {}),
                    }
                    prepared_calls.append((idx, wire_call, cache_key))

            elapsed_ms = 0.0
            raw_results: list[Any] = []
            if prepared_calls:
                with self._lock:
                    if self._closed:
                        raise ModelError("The models folder was closed.", 409)
                    loaded = self._workers.get(worker_key)
                    if loaded and (loaded[0] != sha256 or not loaded[1].alive):
                        self._workers.pop(worker_key, None)
                        stale_worker = loaded[1]
                        loaded = None
                    else:
                        stale_worker = None
                if stale_worker is not None:
                    stale_worker.close()
                new_worker: _Worker | None = None
                if loaded is None:
                    new_worker = _Worker(file, function, self.timeout_s)
                    # The code must not have changed between the check and the load.
                    if self._digest(file, base_function) != sha256:
                        new_worker.close()
                        raise ModelError("The code changed. Review it and run it again.", 409)
                    loaded = (sha256, new_worker)
                started = time.perf_counter()
                closed_before_start = False
                with self._lock:
                    if self._closed:
                        closed_before_start = True
                    else:
                        if new_worker is not None:
                            self._workers[worker_key] = loaded
                        self._running.setdefault(body["model"], {})[fidelity] = (
                            started,
                            loaded[1],
                        )
                if closed_before_start:
                    if new_worker is not None:
                        new_worker.close()
                    raise ModelError("The models folder was closed.", 409)
                try:
                    raw_results = loaded[1].evaluate([c for _, c, _ in prepared_calls], timeout_s)
                finally:
                    with self._lock:
                        active = self._running.get(body["model"])
                        if active is not None:
                            active.pop(fidelity, None)
                            if not active:
                                self._running.pop(body["model"], None)
                elapsed_ms = (time.perf_counter() - started) * 1000
            per_call_ms = elapsed_ms / len(prepared_calls) if prepared_calls else 0.0
            model_ms = elapsed_ms + cached_model_ms
            results: list[Any] = [None] * len(calls)
            for idx, item in cached_results.items():
                results[idx] = item
            for idx, message in missing_errors.items():
                results[idx] = {"error": message}
            for (idx, _, cache_key), item in zip(prepared_calls, raw_results, strict=True):
                if isinstance(item, dict) and "dataOutputs" in item:
                    item = dict(item)
                    item["dataOutputs"] = {
                        port: self._put_artifact(payload)
                        for port, payload in item["dataOutputs"].items()
                    }
                if (
                    cache_key is not None
                    and isinstance(item, dict)
                    and "error" not in item
                    and "outputs" in item
                ):
                    self._write_cache_json(
                        "runs",
                        f"{cache_key}.json",
                        {"result": item, "runMs": round(per_call_ms, 3)},
                    )
                results[idx] = item
            return {
                "sha256": sha256,
                "results": results,
                "elapsedMs": round(elapsed_ms, 3),
                "modelMs": round(model_ms, 3),
                **({"cacheHits": cache_hits} if cache_hits else {}),
            }

    def save(self, body: dict[str, Any]) -> dict[str, Any]:
        """Keep a file the user dropped on the canvas. Never replaces other code."""
        if set(body) != {"name", "text"}:
            raise ModelError("Expected name and text.")
        name, text = body["name"], body["text"]
        if not isinstance(name, str) or not FILE_NAME.fullmatch(name):
            raise ModelError("Use a file name such as heat_sink.py.")
        if not isinstance(text, str) or len(text.encode()) > MAX_SOURCE_BYTES:
            raise ModelError("The file is too large.")
        path = self.root / name
        data = text.encode()
        try:
            with path.open("xb") as file:
                file.write(data)
        except FileExistsError:
            if self._inside(path).read_bytes() != data:
                raise ModelError(
                    f"{name} already exists in the models folder with other content.", 409
                ) from None
        self._sources.pop(path, None)
        return {"models": [m for m in self.list()["models"] if m.get("file") == name]}

    def close(self) -> None:
        with self._lock:
            self._closed = True
            workers = [worker for _, worker in self._workers.values()]
            self._workers.clear()
            running_workers = [
                worker
                for by_fidelity in self._running.values()
                for _, worker in by_fidelity.values()
            ]
        for worker in {*workers, *running_workers}:
            worker.stopped = True
            worker.close()
