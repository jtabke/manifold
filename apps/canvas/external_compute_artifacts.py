"""Content-addressed file & field artifact store for Manifold External Compute.

Stores CAD, FEA, CFD files (STEP, STL, VTK, CSV, netlists) and multi-dimensional
numeric fields out-of-band from JSON control messages, addressed strictly by
SHA-256 digest (`^[0-9a-f]{64}$`) so path traversal is impossible.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import struct
import tempfile
import threading
from pathlib import Path
from typing import Any

MAX_ARTIFACT_BYTES = int(
    os.environ.get("MANIFOLD_EXTERNAL_MAX_ARTIFACT_BYTES", str(64 * 1024 * 1024))
)  # 64 MiB default
MAX_STORE_BYTES = int(
    os.environ.get("MANIFOLD_EXTERNAL_MAX_STORE_BYTES", str(512 * 1024 * 1024))
)  # 512 MiB default

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]")
_MEDIA_TYPE_RE = re.compile(r"^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$")


def sanitize_filename(raw: str | None, fallback: str = "artifact.bin") -> str:
    if not raw or not isinstance(raw, str):
        return fallback
    base = Path(raw).name.strip()
    cleaned = _SAFE_FILENAME_RE.sub("_", base)[:128].strip(".")
    return cleaned or fallback


def sanitize_media_type(raw: str | None, fallback: str = "application/octet-stream") -> str:
    if not raw or not isinstance(raw, str):
        return fallback
    head = raw.split(";", 1)[0].strip().lower()
    return head if _MEDIA_TYPE_RE.match(head) else fallback


def is_valid_artifact_id(artifact_id: Any) -> bool:
    return isinstance(artifact_id, str) and bool(_SHA256_RE.match(artifact_id))


class ArtifactStore:
    """Thread-safe, bounded, SHA-256 content-addressed artifact store on local disk."""

    def __init__(
        self,
        root: Path | str | None = None,
        *,
        max_artifact_bytes: int = MAX_ARTIFACT_BYTES,
        max_store_bytes: int = MAX_STORE_BYTES,
    ) -> None:
        if root is None:
            env_dir = os.environ.get("MANIFOLD_EXTERNAL_ARTIFACT_DIR")
            if env_dir:
                self.root = Path(env_dir).resolve()
                self.root.mkdir(parents=True, exist_ok=True)
                self._owns_dir = False
            else:
                self.root = Path(
                    tempfile.mkdtemp(prefix="manifold-ext-artifacts-")
                ).resolve()
                self._owns_dir = True
        else:
            self.root = Path(root).resolve()
            self.root.mkdir(parents=True, exist_ok=True)
            self._owns_dir = False
        self.max_artifact_bytes = max(1024, int(max_artifact_bytes))
        self.max_store_bytes = max(self.max_artifact_bytes, int(max_store_bytes))
        self._lock = threading.Lock()

    def _data_path(self, artifact_id: str) -> Path:
        if not is_valid_artifact_id(artifact_id):
            raise ValueError(f"Invalid artifactId '{artifact_id}'")
        return self.root / f"{artifact_id}.bin"

    def _meta_path(self, artifact_id: str) -> Path:
        if not is_valid_artifact_id(artifact_id):
            raise ValueError(f"Invalid artifactId '{artifact_id}'")
        return self.root / f"{artifact_id}.meta.json"

    def _evict_if_needed(self, incoming_bytes: int) -> None:
        entries: list[tuple[float, int, str]] = []
        total = 0
        for p in self.root.glob("*.bin"):
            try:
                st = p.stat()
            except OSError:
                continue
            aid = p.stem
            if not is_valid_artifact_id(aid):
                continue
            total += st.st_size
            entries.append((st.st_mtime, st.st_size, aid))
        if total + incoming_bytes <= self.max_store_bytes:
            return
        entries.sort(key=lambda item: item[0])
        for _mtime, sz, aid in entries:
            if total + incoming_bytes <= self.max_store_bytes:
                break
            for target in (self._data_path(aid), self._meta_path(aid)):
                try:
                    target.unlink(missing_ok=True)
                except OSError:
                    pass
            total -= sz

    def _atomic_write_bytes(self, target: Path, data: bytes) -> None:
        tmp = self.root / f".{target.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            tmp.write_bytes(data)
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)

    def put_bytes(
        self,
        data: bytes,
        *,
        filename: str | None = None,
        media_type: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(data, (bytes, bytearray)):
            raise ValueError("Artifact data must be bytes")
        raw = bytes(data)
        if len(raw) == 0:
            raise ValueError("Artifact payload cannot be empty")
        if len(raw) > self.max_artifact_bytes:
            raise ValueError(
                f"Artifact exceeds maximum size of {self.max_artifact_bytes} bytes"
            )
        digest = hashlib.sha256(raw).hexdigest()
        safe_name = sanitize_filename(filename)
        safe_mime = sanitize_media_type(media_type)
        meta = {
            "kind": "file",
            "artifactId": digest,
            "filename": safe_name,
            "mediaType": safe_mime,
            "sizeBytes": len(raw),
            "sha256": digest,
        }
        with self._lock:
            dp = self._data_path(digest)
            mp = self._meta_path(digest)
            if not dp.exists():
                self._evict_if_needed(len(raw))
                self._atomic_write_bytes(dp, raw)
            self._atomic_write_bytes(
                mp, json.dumps(meta, sort_keys=True).encode("utf-8")
            )
        return meta

    def put_field(
        self,
        values: list[float] | tuple[float, ...],
        *,
        shape: list[int] | tuple[int, ...],
        unit: str = "1",
        filename: str | None = None,
    ) -> dict[str, Any]:
        if not shape or any(type(d) is not int or d <= 0 for d in shape):
            raise ValueError("Field shape must be a non-empty list of positive integers")
        expected_count = 1
        for d in shape:
            expected_count *= d
        if len(values) != expected_count:
            raise ValueError(
                f"Field length {len(values)} does not match shape {list(shape)} ({expected_count})"
            )
        f_min = math.inf
        f_max = -math.inf
        f_sum = 0.0
        f_sq = 0.0
        packed = bytearray(8 * expected_count)
        for i, v in enumerate(values):
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                raise ValueError(f"Field element {i} must be a finite number")
            fv = float(v)
            if not math.isfinite(fv):
                raise ValueError(f"Field element {i} must be finite")
            if fv == 0.0:
                fv = 0.0
            if fv < f_min:
                f_min = fv
            if fv > f_max:
                f_max = fv
            f_sum += fv
            f_sq += fv * fv
            struct.pack_into("<d", packed, 8 * i, fv)

        file_meta = self.put_bytes(
            bytes(packed),
            filename=filename or "field.f64.bin",
            media_type="application/octet-stream",
        )
        # Bounded preview (at most 64 evenly spaced values)
        max_preview = 64
        if expected_count <= max_preview:
            preview = [float(v) for v in values]
        else:
            step = (expected_count - 1) / (max_preview - 1)
            preview = [float(values[round(i * step)]) for i in range(max_preview)]

        return {
            "kind": "field",
            "artifactId": file_meta["artifactId"],
            "shape": [int(d) for d in shape],
            "dtype": "float64",
            "unit": str(unit or "1"),
            "sizeBytes": file_meta["sizeBytes"],
            "sha256": file_meta["sha256"],
            "summary": {
                "min": f_min,
                "max": f_max,
                "mean": f_sum / expected_count,
                "l2Norm": math.sqrt(f_sq),
                "count": expected_count,
            },
            "preview": preview,
        }

    def _get_meta_locked(self, artifact_id: str) -> dict[str, Any] | None:
        if not is_valid_artifact_id(artifact_id):
            return None
        mp = self._meta_path(artifact_id)
        dp = self._data_path(artifact_id)
        if not dp.exists():
            return None
        if mp.exists():
            try:
                return json.loads(mp.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass
        try:
            st = dp.stat()
        except OSError:
            return None
        return {
            "kind": "file",
            "artifactId": artifact_id,
            "filename": f"{artifact_id[:12]}.bin",
            "mediaType": "application/octet-stream",
            "sizeBytes": st.st_size,
            "sha256": artifact_id,
        }

    def get_meta(self, artifact_id: str) -> dict[str, Any] | None:
        if not is_valid_artifact_id(artifact_id):
            return None
        with self._lock:
            return self._get_meta_locked(artifact_id)

    def get_path(self, artifact_id: str) -> Path | None:
        if not is_valid_artifact_id(artifact_id):
            return None
        with self._lock:
            dp = self._data_path(artifact_id)
            return dp if dp.exists() else None

    def get_bytes(self, artifact_id: str) -> tuple[bytes, dict[str, Any]] | None:
        if not is_valid_artifact_id(artifact_id):
            return None
        with self._lock:
            dp = self._data_path(artifact_id)
            try:
                raw = dp.read_bytes()
            except OSError:
                return None
            meta = self._get_meta_locked(artifact_id)
            if meta is None:
                return None
            return raw, meta

    def close(self) -> None:
        if self._owns_dir:
            import shutil

            shutil.rmtree(self.root, ignore_errors=True)
