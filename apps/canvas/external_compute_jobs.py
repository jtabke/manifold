"""Async job queue and parallel parameter sweep manager for Manifold External Compute.

Replaces the narrow 15 s / 2-slot synchronous-only pipe with:
- Configurable concurrent worker pool (default min(8, max(4, cpu_count))).
- Long-running async jobs (up to 3,600 s configurable) with clean subprocess
  cancellation (`SIGTERM` -> `SIGKILL`).
- Parallel parameter sweeps (up to 256 points) with content-addressed request
  deduplication across concurrent workers.
- Shared content-addressed `ArtifactStore` for CAD/FEA/CFD files and fields.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from typing import Any
import uuid

from external_compute_artifacts import ArtifactStore

ROOT = Path(__file__).resolve().parent
WORKER_PATH = ROOT / "external_compute.py"

DEFAULT_WORKERS = min(8, max(4, os.cpu_count() or 4))
MAX_WORKERS = 32
DEFAULT_ASYNC_TIMEOUT_MS = 300_000  # 5 minutes
MAX_ASYNC_TIMEOUT_MS = int(
    os.environ.get("MANIFOLD_EXTERNAL_COMPUTE_MAX_TIMEOUT_MS", str(3_600_000))
)  # 1 hour default
MAX_SWEEP_POINTS = 256
MAX_RETAINED_JOBS = 512
MAX_RETAINED_SWEEPS = 128


def resolve_worker_count(requested: int | None = None) -> int:
    if requested is not None:
        return max(1, min(MAX_WORKERS, int(requested)))
    env_val = os.environ.get("MANIFOLD_EXTERNAL_COMPUTE_WORKERS")
    if env_val:
        try:
            return max(1, min(MAX_WORKERS, int(env_val)))
        except ValueError:
            pass
    return DEFAULT_WORKERS


def _canonical_key(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class ExternalComputeJobManager:
    """Thread-safe async subprocess job and parallel sweep scheduler."""

    def __init__(
        self,
        *,
        max_workers: int | None = None,
        artifact_store: ArtifactStore | None = None,
        thread_env: dict[str, str] | None = None,
        max_request_bytes: int = 1_048_576,
        max_response_bytes: int = 2_097_152,
    ) -> None:
        self.max_workers = resolve_worker_count(max_workers)
        self.artifact_store = artifact_store or ArtifactStore()
        self._owns_artifacts = artifact_store is None
        self.thread_env = dict(thread_env or {})
        self.max_request_bytes = max_request_bytes
        self.max_response_bytes = max_response_bytes

        self._pool = ThreadPoolExecutor(
            max_workers=self.max_workers, thread_name_prefix="manifold-ext"
        )
        self._lock = threading.Lock()
        self._shutdown = False
        self._jobs: dict[str, dict[str, Any]] = {}
        self._procs: dict[str, subprocess.Popen[bytes]] = {}
        self._sweeps: dict[str, dict[str, Any]] = {}
        self._cache: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _terminate_and_reap(
        proc: subprocess.Popen[bytes], *, close_pipes: bool = False
    ) -> None:
        try:
            proc.terminate()
        except OSError:
            pass
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except OSError:
                pass
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                pass
        if close_pipes:
            for stream in (proc.stdin, proc.stdout, proc.stderr):
                if stream is not None:
                    try:
                        stream.close()
                    except OSError:
                        pass

    def _cached_artifacts_present(self, cached: dict[str, Any]) -> bool:
        outputs = cached.get("outputs")
        if not isinstance(outputs, dict):
            return True
        for val in outputs.values():
            if isinstance(val, dict) and val.get("kind") in ("file", "field"):
                aid = val.get("artifactId")
                if not isinstance(aid, str) or self.artifact_store.get_path(aid) is None:
                    return False
        return True

    @staticmethod
    def _resolve_timeout_ms(timeout_ms: int | float | None) -> float:
        if timeout_ms is None:
            return float(DEFAULT_ASYNC_TIMEOUT_MS)
        if (
            isinstance(timeout_ms, bool)
            or not isinstance(timeout_ms, (int, float))
            or not math.isfinite(timeout_ms)
            or timeout_ms < 50
        ):
            raise ValueError("timeoutMs must be a finite number >= 50")
        return min(float(timeout_ms), float(MAX_ASYNC_TIMEOUT_MS))

    def _validate_worker_payload(self, worker_payload: dict[str, Any]) -> None:
        stdin_bytes = json.dumps(worker_payload, allow_nan=False).encode("utf-8")
        if len(stdin_bytes) > self.max_request_bytes:
            raise ValueError("Encoded compute request exceeds maximum size")

    @staticmethod
    def _make_job_record(
        job_id: str,
        worker_payload: dict[str, Any],
        timeout_ms: float,
        submitted_at: float,
    ) -> dict[str, Any]:
        return {
            "jobId": job_id,
            "adapterId": worker_payload.get("adapterId"),
            "adapterVersion": worker_payload.get("adapterVersion"),
            "status": "queued",
            "submittedAt": submitted_at,
            "startedAt": None,
            "finishedAt": None,
            "elapsedMs": 0.0,
            "timeoutMs": timeout_ms,
            "result": None,
            "error": None,
        }

    def _prune_old(self) -> None:
        if len(self._jobs) > MAX_RETAINED_JOBS:
            terminal = [
                (j["submittedAt"], jid)
                for jid, j in self._jobs.items()
                if j["status"] not in ("queued", "running")
            ]
            terminal.sort()
            for _ts, jid in terminal[: len(self._jobs) - MAX_RETAINED_JOBS]:
                self._jobs.pop(jid, None)
        if len(self._sweeps) > MAX_RETAINED_SWEEPS:
            terminal = [
                (s["submittedAt"], sid)
                for sid, s in self._sweeps.items()
                if s["status"] not in ("queued", "running")
            ]
            terminal.sort()
            for _ts, sid in terminal[: len(self._sweeps) - MAX_RETAINED_SWEEPS]:
                self._sweeps.pop(sid, None)

    def _run_job(
        self,
        job_id: str,
        worker_payload: dict[str, Any],
        timeout_s: float,
        cache_key: str,
    ) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job["status"] == "cancelled" or self._shutdown:
                return
            cached = self._cache.get(cache_key)
            if cached is not None:
                if self._cached_artifacts_present(cached):
                    job["status"] = "completed"
                    job["startedAt"] = time.time()
                    job["finishedAt"] = job["startedAt"]
                    job["elapsedMs"] = 0.0
                    job["result"] = {**cached, "cached": True}
                    return
                self._cache.pop(cache_key, None)
            job["status"] = "running"
            job["startedAt"] = time.time()

        stdin_bytes = json.dumps(worker_payload, allow_nan=False).encode("utf-8")
        env = {
            **self.thread_env,
            "MANIFOLD_EXTERNAL_ARTIFACT_DIR": str(self.artifact_store.root),
        }
        t0 = time.perf_counter()
        proc: subprocess.Popen[bytes] | None = None
        try:
            proc = subprocess.Popen(
                [sys.executable, "-I", str(WORKER_PATH), "--execute"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
                cwd=ROOT,
            )
            cancelled_early = False
            with self._lock:
                job = self._jobs.get(job_id)
                if not job or job["status"] == "cancelled" or self._shutdown:
                    cancelled_early = True
                else:
                    self._procs[job_id] = proc
            if cancelled_early:
                self._terminate_and_reap(proc, close_pipes=True)
                return

            try:
                stdout, stderr = proc.communicate(input=stdin_bytes, timeout=timeout_s)
            except subprocess.TimeoutExpired:
                self._terminate_and_reap(proc, close_pipes=True)
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                with self._lock:
                    self._procs.pop(job_id, None)
                    job = self._jobs.get(job_id)
                    if job and job["status"] != "cancelled":
                        job["status"] = "timeout"
                        job["finishedAt"] = time.time()
                        job["elapsedMs"] = elapsed_ms
                        job["error"] = (
                            f"External compute job timed out after {timeout_s:.1f}s."
                        )
                return

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            with self._lock:
                self._procs.pop(job_id, None)
                job = self._jobs.get(job_id)
                if not job or job["status"] == "cancelled":
                    return

            if len(stdout) > self.max_response_bytes + 16:
                with self._lock:
                    job["status"] = "failed"
                    job["finishedAt"] = time.time()
                    job["elapsedMs"] = elapsed_ms
                    job["error"] = "External compute response exceeded maximum size."
                return

            try:
                parsed = json.loads(stdout.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                err_msg = stderr.decode("utf-8", errors="replace").strip()
                with self._lock:
                    job["status"] = "failed"
                    job["finishedAt"] = time.time()
                    job["elapsedMs"] = elapsed_ms
                    job["error"] = (
                        f"External compute worker returned invalid JSON"
                        + (f": {err_msg[:240]}" if err_msg else ".")
                    )
                return

            if not isinstance(parsed, dict):
                with self._lock:
                    job["status"] = "failed"
                    job["finishedAt"] = time.time()
                    job["elapsedMs"] = elapsed_ms
                    job["error"] = "External compute worker returned invalid response."
                return

            status_val = parsed.get("status")
            with self._lock:
                job["finishedAt"] = time.time()
                job["elapsedMs"] = elapsed_ms
                job["result"] = parsed
                if status_val == "ok":
                    job["status"] = "completed"
                    if len(self._cache) < 512:
                        self._cache[cache_key] = parsed
                else:
                    job["status"] = "failed"
                    diags = parsed.get("diagnostics")
                    job["error"] = (
                        "; ".join(str(d) for d in diags)
                        if isinstance(diags, list) and diags
                        else f"Worker returned status '{status_val}'."
                    )
        except OSError as exc:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            with self._lock:
                self._procs.pop(job_id, None)
                job = self._jobs.get(job_id)
                if job and job["status"] != "cancelled":
                    job["status"] = "failed"
                    job["finishedAt"] = time.time()
                    job["elapsedMs"] = elapsed_ms
                    job["error"] = f"Worker launch failed: {exc}"

    def submit_job(
        self,
        worker_payload: dict[str, Any],
        *,
        timeout_ms: int | float | None = None,
        bypass_cache: bool = False,
    ) -> dict[str, Any]:
        t_ms = self._resolve_timeout_ms(timeout_ms)
        self._validate_worker_payload(worker_payload)

        job_id = f"job-{uuid.uuid4().hex[:16]}"
        cache_key = (
            f"nocache-{job_id}" if bypass_cache else _canonical_key(worker_payload)
        )
        now = time.time()
        record = self._make_job_record(job_id, worker_payload, t_ms, now)
        with self._lock:
            if self._shutdown:
                raise RuntimeError("External compute job manager is shut down")
            self._prune_old()
            self._jobs[job_id] = record
            self._pool.submit(
                self._run_job, job_id, worker_payload, t_ms / 1000.0, cache_key
            )
        return self.get_job(job_id) or record

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            out = dict(job)
            if out["status"] == "running" and out["startedAt"] is not None:
                out["elapsedMs"] = (time.time() - out["startedAt"]) * 1000.0
            return out

    def cancel_job(self, job_id: str) -> dict[str, Any] | None:
        proc: subprocess.Popen[bytes] | None = None
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            if job["status"] in ("queued", "running"):
                job["status"] = "cancelled"
                job["finishedAt"] = time.time()
                if job["startedAt"] is not None:
                    job["elapsedMs"] = (job["finishedAt"] - job["startedAt"]) * 1000.0
                job["error"] = "Cancelled by caller."
                proc = self._procs.pop(job_id, None)
        if proc is not None:
            self._terminate_and_reap(proc, close_pipes=False)
        return self.get_job(job_id)

    def submit_sweep(
        self,
        *,
        protocol_version: int,
        adapter_id: str,
        adapter_version: str,
        points: list[dict[str, Any]],
        options: dict[str, Any],
        timeout_ms: int | float | None = None,
    ) -> dict[str, Any]:
        if not isinstance(points, list) or not (1 <= len(points) <= MAX_SWEEP_POINTS):
            raise ValueError(
                f"points must be an array of 1..{MAX_SWEEP_POINTS} input maps"
            )
        t_ms = self._resolve_timeout_ms(timeout_ms)
        prepared: list[tuple[str, dict[str, Any], str]] = []
        for idx, pt in enumerate(points):
            if not isinstance(pt, dict):
                raise ValueError(f"points[{idx}] must be an input object")
            payload = {
                "protocolVersion": protocol_version,
                "adapterId": adapter_id,
                "adapterVersion": adapter_version,
                "inputs": pt,
                "options": options,
            }
            self._validate_worker_payload(payload)
            job_id = f"job-{uuid.uuid4().hex[:16]}"
            prepared.append((job_id, payload, _canonical_key(payload)))

        sweep_id = f"sweep-{uuid.uuid4().hex[:16]}"
        job_ids = [job_id for job_id, _, _ in prepared]
        now = time.time()
        sweep_record: dict[str, Any] = {
            "sweepId": sweep_id,
            "adapterId": adapter_id,
            "adapterVersion": adapter_version,
            "jobIds": job_ids,
            "total": len(job_ids),
            "submittedAt": now,
            "status": "running",
        }
        with self._lock:
            if self._shutdown:
                raise RuntimeError("External compute job manager is shut down")
            self._prune_old()
            for job_id, payload, _ in prepared:
                self._jobs[job_id] = self._make_job_record(job_id, payload, t_ms, now)
            self._sweeps[sweep_id] = sweep_record
            for job_id, payload, cache_key in prepared:
                self._pool.submit(
                    self._run_job, job_id, payload, t_ms / 1000.0, cache_key
                )
        return self.get_sweep(sweep_id) or sweep_record

    def get_sweep(self, sweep_id: str) -> dict[str, Any] | None:
        with self._lock:
            sweep = self._sweeps.get(sweep_id)
            if not sweep:
                return None
            job_ids = list(sweep["jobIds"])
            base = {
                "sweepId": sweep["sweepId"],
                "adapterId": sweep["adapterId"],
                "adapterVersion": sweep["adapterVersion"],
                "total": sweep["total"],
                "submittedAt": sweep["submittedAt"],
            }

        results: list[dict[str, Any]] = []
        completed = 0
        failed = 0
        cancelled = 0
        running = 0
        queued = 0
        for idx, jid in enumerate(job_ids):
            j = self.get_job(jid)
            if not j:
                failed += 1
                results.append({"index": idx, "jobId": jid, "status": "failed"})
                continue
            st = j["status"]
            if st == "completed":
                completed += 1
            elif st in ("failed", "timeout"):
                failed += 1
            elif st == "cancelled":
                cancelled += 1
            elif st == "running":
                running += 1
            else:
                queued += 1
            results.append(
                {
                    "index": idx,
                    "jobId": jid,
                    "status": st,
                    "elapsedMs": j["elapsedMs"],
                    "result": j["result"],
                    "error": j["error"],
                }
            )

        if running > 0 or queued > 0:
            overall = "running" if running > 0 else "queued"
        elif cancelled > 0 and completed == 0:
            overall = "cancelled"
        elif failed > 0 and completed == 0:
            overall = "failed"
        elif failed > 0 or cancelled > 0:
            overall = "partial"
        else:
            overall = "completed"

        with self._lock:
            if sweep_id in self._sweeps:
                self._sweeps[sweep_id]["status"] = overall

        return {
            **base,
            "status": overall,
            "completed": completed,
            "failed": failed,
            "cancelled": cancelled,
            "running": running,
            "queued": queued,
            "workerPoolSize": self.max_workers,
            "results": results,
        }

    def cancel_sweep(self, sweep_id: str) -> dict[str, Any] | None:
        with self._lock:
            sweep = self._sweeps.get(sweep_id)
            if not sweep:
                return None
            job_ids = list(sweep["jobIds"])
        for jid in job_ids:
            self.cancel_job(jid)
        return self.get_sweep(sweep_id)

    def shutdown(self) -> None:
        with self._lock:
            self._shutdown = True
            procs = list(self._procs.values())
            self._procs.clear()
        for proc in procs:
            self._terminate_and_reap(proc, close_pipes=False)
        self._pool.shutdown(wait=True, cancel_futures=True)
        if self._owns_artifacts:
            self.artifact_store.close()
